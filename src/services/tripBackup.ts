import type { HolidayTrip, SketchbookDay } from '../types/sketchbook';
import { buildZip, readZip, type ZipFile } from '../utils/zipArchive';
import { deletePhotoBlobs, getPhotoBlob, savePhotoBlobs } from './storage';

const FORMAT = 'wandersketch-backup';
const DETAILS_FILE = 'backup.json';
const SAVE_BATCH = 20;

interface BackupDetails {
  format: typeof FORMAT;
  version: 1;
  trip: HolidayTrip;
  /** Photo id to its file in the backup */
  photoFiles: Record<string, string>;
}

type Progress = (done: number, total: number) => void;

/** One file holding the trip, its notes and every original photo. */
export async function createTripBackup(
  trip: HolidayTrip,
  onProgress?: Progress
): Promise<{ file: Blob; missingCount: number }> {
  const photoFiles: Record<string, string> = {};
  const files: ZipFile[] = [];
  let missingCount = 0;

  for (const photo of Object.values(trip.photos)) {
    if (photo.demoDataUrl) continue;
    const blob = await getPhotoBlob(photo.id);
    if (!blob) {
      missingCount++;
      continue;
    }
    const number = String(files.length + 1).padStart(4, '0');
    const name = `photos/${number}-${photo.fileName.replace(/[\\/:*?"<>|]/g, '_')}`;
    photoFiles[photo.id] = name;
    files.push({ name, data: blob });
  }

  const details: BackupDetails = { format: FORMAT, version: 1, trip, photoFiles };
  const file = await buildZip(
    [{ name: DETAILS_FILE, data: new Blob([JSON.stringify(details)]) }, ...files],
    { onProgress }
  );
  return { file, missingCount };
}

const newId = (kind: string) =>
  `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Loads a backup as a separate trip with its own photo ids, so deleting one copy can never
 * delete the photos of another. The caller saves the returned trip.
 */
export async function restoreTripBackup(
  file: Blob,
  onProgress?: Progress
): Promise<HolidayTrip> {
  const entries = await readZip(file);
  const readDetails = entries.get(DETAILS_FILE);
  if (!readDetails) throw new Error('This ZIP is not a WanderSketch backup.');
  const details = JSON.parse(await (await readDetails()).text()) as BackupDetails;
  if (details.format !== FORMAT || !Array.isArray(details.trip?.days)) {
    throw new Error('This ZIP is not a WanderSketch backup.');
  }
  if (details.version !== 1) {
    throw new Error('This backup was made by a newer version. Refresh the page and try again.');
  }

  const { trip, photoFiles } = details;
  const newIds = new Map(Object.keys(trip.photos).map((id, i) => [id, newId(`photo${i}`)]));
  const saved: string[] = [];
  try {
    const wanted = Object.entries(photoFiles);
    for (let i = 0; i < wanted.length; i += SAVE_BATCH) {
      const batch: Record<string, Blob> = {};
      for (const [id, name] of wanted.slice(i, i + SAVE_BATCH)) {
        const read = entries.get(name);
        const target = newIds.get(id);
        if (!read || !target) throw new Error(`"${name}" is missing from this backup.`);
        const photo = await read();
        batch[target] = photo.slice(0, photo.size, trip.photos[id].mimeType);
      }
      saved.push(...Object.keys(batch));
      await savePhotoBlobs(batch);
      onProgress?.(Math.min(i + SAVE_BATCH, wanted.length), wanted.length);
    }
  } catch (err) {
    await deletePhotoBlobs(saved);
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      throw new Error('There is not enough space in this browser for the photos in this backup.');
    }
    throw err;
  }

  const renamed = (ids: string[]) => ids.flatMap((id) => newIds.get(id) ?? []);
  return {
    ...trip,
    id: newId('trip'),
    updatedAt: new Date().toISOString(),
    // A separate trip, so it must not save over the first one's copy in Google Drive
    online: undefined,
    photos: Object.fromEntries(
      Object.entries(trip.photos).map(([id, photo]) => {
        const target = newIds.get(id)!;
        return [target, { ...photo, id: target }];
      })
    ),
    days: trip.days.map(
      (day): SketchbookDay => ({
        ...day,
        unmatchedPhotoIds: renamed(day.unmatchedPhotoIds),
        entries: day.entries.map((e) =>
          e.kind === 'stop'
            ? { kind: 'stop', stop: { ...e.stop, photoIds: renamed(e.stop.photoIds) } }
            : e
        ),
      })
    ),
  };
}
