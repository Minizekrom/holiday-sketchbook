import exifr from 'exifr';
import JSZip from 'jszip';
import type { LatLng, SketchPhoto } from '../types/sketchbook';
import { findHeicExif, toDisplayableBlob } from './heicConverter';
import { wallClock } from './holidayTime';

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'heic',
  'heif',
]);

interface TakeoutSidecar {
  title?: string;
  description?: string;
  photoTakenTime?: { timestamp?: string };
  creationTime?: { timestamp?: string };
  geoData?: { latitude?: number; longitude?: number };
  geoDataExif?: { latitude?: number; longitude?: number };
}

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function baseName(path: string): string {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] ?? path;
}

function normalizeSidecarKey(fileName: string): string {
  return fileName
    .toLowerCase()
    .replace(/\.supplemental-metadata\.json$/i, '')
    .replace(/\.json$/i, '');
}

function guessMimeType(fileName: string, fallback?: string): string {
  if (fallback && fallback.startsWith('image/')) return fallback;
  const ext = getExt(fileName);
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'heic':
      return 'image/heic';
    case 'heif':
      return 'image/heif';
    default:
      return 'image/jpeg';
  }
}

export function deterministicTilt(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  // Range: -2.6 to +2.6 degrees
  const normalized = (Math.abs(hash) % 52) / 10 - 2.6;
  return Number(normalized.toFixed(1));
}

function extractSidecarCoords(sidecar?: TakeoutSidecar): LatLng | undefined {
  if (!sidecar) return undefined;
  const candidates = [sidecar.geoDataExif, sidecar.geoData];
  for (const g of candidates) {
    if (
      g &&
      typeof g.latitude === 'number' &&
      typeof g.longitude === 'number' &&
      (g.latitude !== 0 || g.longitude !== 0)
    ) {
      return { lat: g.latitude, lng: g.longitude };
    }
  }
  return undefined;
}

function extractSidecarDate(sidecar?: TakeoutSidecar): string | undefined {
  const raw = sidecar?.photoTakenTime?.timestamp ?? sidecar?.creationTime?.timestamp;
  if (!raw) return undefined;
  const sec = Number(raw);
  if (!Number.isFinite(sec) || sec <= 0) return undefined;
  const d = new Date(sec * 1000);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

async function parseSingleImage(
  fileName: string,
  blob: Blob,
  lastModified: number | undefined,
  sidecar: TakeoutSidecar | undefined,
  source: 'upload' | 'google-picker',
  extraMeta?: { takenAt?: string; caption?: string }
): Promise<{ photo: SketchPhoto; blob: Blob }> {
  let takenAt: string | undefined;
  let coords: LatLng | undefined;

  try {
    const exif = (await exifr.parse((await findHeicExif(fileName, blob)) ?? blob, {
      gps: true,
      pick: [
        'DateTimeOriginal',
        'CreateDate',
        'ModifyDate',
        'latitude',
        'longitude',
        'GPSLatitude',
        'GPSLongitude',
      ],
    })) as Record<string, unknown> | undefined;

    if (exif) {
      const dt = exif.DateTimeOriginal ?? exif.CreateDate ?? exif.ModifyDate;
      if (!takenAt && dt instanceof Date && !Number.isNaN(dt.getTime())) {
        // Cameras store the local time where the photo was taken
        takenAt = wallClock(dt);
      } else if (!takenAt && typeof dt === 'string') {
        const parsed = new Date(dt);
        if (!Number.isNaN(parsed.getTime())) takenAt = wallClock(parsed);
      }

      if (
        typeof exif.latitude === 'number' &&
        typeof exif.longitude === 'number' &&
        Number.isFinite(exif.latitude) &&
        Number.isFinite(exif.longitude) &&
        (exif.latitude !== 0 || exif.longitude !== 0)
      ) {
        coords = { lat: exif.latitude, lng: exif.longitude };
      }
    }
  } catch {
    // Some PNGs/WebPs/HEICs may have no EXIF; fall back gracefully
  }

  if (!takenAt) {
    takenAt = extraMeta?.takenAt ?? extractSidecarDate(sidecar);
  }
  if (!takenAt && lastModified && lastModified > 0) {
    const d = new Date(lastModified);
    if (!Number.isNaN(d.getTime())) takenAt = d.toISOString();
  }
  if (!coords) {
    coords = extractSidecarCoords(sidecar);
  }

  const id = `photo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const mimeType = guessMimeType(fileName, blob.type);

  const photo: SketchPhoto = {
    id,
    fileName,
    takenAt,
    coords,
    caption: extraMeta?.caption ?? (sidecar?.description?.trim() || undefined),
    source,
    mimeType,
    tiltDeg: deterministicTilt(`${fileName}-${takenAt ?? id}`),
  };

  return { photo, blob };
}

export async function parsePhotoFiles(
  files: File[],
  onProgress?: (processed: number, total: number) => void
): Promise<{ photos: SketchPhoto[]; blobs: Record<string, Blob>; warnings: string[] }> {
  const rawImages: Array<{ name: string; blob: Blob; lastModified?: number }> = [];
  const sidecars = new Map<string, TakeoutSidecar>();
  const warnings: string[] = [];

  for (const file of files) {
    const ext = getExt(file.name);

    if (ext === 'zip') {
      try {
        const zip = await JSZip.loadAsync(file);
        const entries = Object.values(zip.files).filter((f) => !f.dir);
        for (const entry of entries) {
          const name = baseName(entry.name);
          if (name.startsWith('._') || entry.name.includes('__MACOSX')) continue;
          const entryExt = getExt(name);
          if (entryExt === 'json') {
            try {
              const text = await entry.async('string');
              const parsed = JSON.parse(text) as TakeoutSidecar;
              const key = normalizeSidecarKey(name);
              sidecars.set(key, parsed);
              if (parsed.title) {
                sidecars.set(parsed.title.toLowerCase(), parsed);
              }
            } catch {
              // Ignore unrelated JSON files inside zip
            }
          } else if (IMAGE_EXTENSIONS.has(entryExt)) {
            const arrayBuf = await entry.async('arraybuffer');
            const blob = new Blob([arrayBuf], { type: guessMimeType(name) });
            rawImages.push({
              name,
              blob,
              lastModified: entry.date?.getTime(),
            });
          }
        }
      } catch {
        warnings.push(`Could not unpack ZIP archive "${file.name}".`);
      }
    } else if (ext === 'json') {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as TakeoutSidecar;
        const name = baseName(file.name);
        sidecars.set(normalizeSidecarKey(name), parsed);
        if (parsed.title) {
          sidecars.set(parsed.title.toLowerCase(), parsed);
        }
      } catch {
        // Ignore non-sidecar JSON
      }
    } else if (IMAGE_EXTENSIONS.has(ext)) {
      rawImages.push({
        name: baseName(file.name),
        blob: file,
        lastModified: file.lastModified,
      });
    }
  }

  const photos: SketchPhoto[] = [];
  const blobs: Record<string, Blob> = {};
  let unconvertedCount = 0;

  for (let i = 0; i < rawImages.length; i++) {
    const img = rawImages[i];
    const lowerName = img.name.toLowerCase();
    const withoutExt = lowerName.replace(/\.[^.]+$/, '');
    const sidecar = sidecars.get(lowerName) ?? sidecars.get(withoutExt);

    const { photo, blob } = await parseSingleImage(
      img.name,
      img.blob,
      img.lastModified,
      sidecar,
      'upload'
    );
    let displayBlob = blob;
    try {
      displayBlob = await toDisplayableBlob(img.name, blob);
      if (displayBlob !== blob) photo.mimeType = displayBlob.type;
    } catch {
      unconvertedCount++;
    }
    photos.push(photo);
    blobs[photo.id] = displayBlob;
    onProgress?.(i + 1, rawImages.length);
  }

  if (unconvertedCount > 0) {
    warnings.push(
      `${unconvertedCount} iPhone photo(s) could not be converted to JPG. Their date & GPS were read, but the picture may not show in this browser.`
    );
  }

  photos.sort((a, b) => (a.takenAt ?? '').localeCompare(b.takenAt ?? ''));
  return { photos, blobs, warnings };
}

export { parseSingleImage };
