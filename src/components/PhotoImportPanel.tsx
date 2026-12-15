import { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Cloud, FolderUp, Image as ImageIcon, Loader2, Upload } from 'lucide-react';
import type { AppSettings, SketchPhoto } from '../types/sketchbook';
import { DEFAULT_GOOGLE_CLIENT_ID } from '../config';
import { importFromGooglePhotosPicker } from '../services/googlePhotosPicker';
import { parsePhotoFiles } from '../services/photoParser';
import { toLocalDateKey } from '../services/timelineParser';

interface PhotoImportPanelProps {
  settings: AppSettings;
  photos: SketchPhoto[];
  onAddPhotos: (photos: SketchPhoto[], blobs: Record<string, Blob>) => void;
  onClearPhotos: () => void;
  onOpenSettings: () => void;
}

export function photoDateRange(photos: SketchPhoto[]): { min: string; max: string } | null {
  const dates = photos
    .map((p) => (p.takenAt ? toLocalDateKey(p.takenAt) : ''))
    .filter(Boolean)
    .sort();
  return dates.length > 0 ? { min: dates[0], max: dates[dates.length - 1] } : null;
}

/** Photo upload and Google Photos sign-in, shared by new holidays and existing trips. */
export function PhotoImportPanel({
  settings,
  photos,
  onAddPhotos,
  onClearPhotos,
  onOpenSettings,
}: PhotoImportPanelProps) {
  const [photoTab, setPhotoTab] = useState<'local' | 'google'>('local');
  const [photoWarnings, setPhotoWarnings] = useState<string[]>([]);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoProgress, setPhotoProgress] = useState<string>('');
  const [pickerStatus, setPickerStatus] = useState<string>('');
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [pickerUrl, setPickerUrl] = useState<string | null>(null);
  const googleClientId = settings.googleClientId.trim() || DEFAULT_GOOGLE_CLIENT_ID;
  const pickerAbortRef = useRef<AbortController | null>(null);

  const photoDateSpan = useMemo(() => photoDateRange(photos), [photos]);
  const gpsPhotoCount = useMemo(() => photos.filter((p) => Boolean(p.coords)).length, [photos]);

  const handleLocalPhotoFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setPhotoLoading(true);
    setPhotoWarnings([]);
    setPhotoProgress('Inspecting files & unpacking ZIPs...');
    try {
      const files = Array.from(fileList);
      const result = await parsePhotoFiles(files, (done, total) => {
        setPhotoProgress(`Preparing photos (${done} / ${total})...`);
      });
      onAddPhotos(result.photos, result.blobs);
      setPhotoWarnings(result.warnings);
    } catch (err) {
      setPhotoWarnings([
        err instanceof Error ? err.message : 'Could not process some photo files.',
      ]);
    } finally {
      setPhotoLoading(false);
      setPhotoProgress('');
    }
  };

  const handleStartGooglePicker = async () => {
    setPickerError(null);
    setPickerStatus('Preparing Google Photos Picker...');
    const controller = new AbortController();
    pickerAbortRef.current = controller;

    try {
      const res = await importFromGooglePhotosPicker(googleClientId, {
        onStatus: (msg) => setPickerStatus(msg),
        onPickerReady: setPickerUrl,
        onProgress: (done, total) => {
          setPickerUrl(null);
          setPickerStatus(`Downloading photo ${done} of ${total}...`);
        },
        signal: controller.signal,
      });
      onAddPhotos(res.photos, res.blobs);
      setPickerStatus(`Imported ${res.photos.length} photos from Google Photos!`);
      if (res.failedCount > 0) {
        setPickerError(
          `${res.failedCount} photo(s) could not be downloaded. Open the picker again to add them.`
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setPickerStatus('Cancelled.');
      } else {
        setPickerError(err instanceof Error ? err.message : 'Google Photos Picker failed.');
        setPickerStatus('');
      }
    } finally {
      pickerAbortRef.current = null;
      setPickerUrl(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-[#F9ECE6] p-2.5 text-[#C85A32]">
          <ImageIcon className="h-5 w-5" />
        </div>
        <div>
          <h3 className="font-display text-lg font-semibold text-[#2B2623]">
            Add Your Google Photos Album
          </h3>
          <p className="text-xs leading-relaxed text-[#6E655D]">
            We read EXIF timestamps &amp; GPS coordinates (plus Google Takeout JSON sidecars)
            to automatically pin each Polaroid to the right day and stop!
          </p>
        </div>
      </div>

      {/* Tab Switcher */}
      <div className="flex gap-2 rounded-xl bg-[#EFE7D8] p-1 text-xs font-medium">
        <button
          type="button"
          onClick={() => setPhotoTab('local')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 transition cursor-pointer ${
            photoTab === 'local'
              ? 'bg-[#FAF6EE] text-[#2B2623] shadow-xs'
              : 'text-[#6E655D] hover:text-[#2B2623]'
          }`}
        >
          <FolderUp className="h-4 w-4" />
          Upload Album ZIP / Folder / Photos
        </button>
        <button
          type="button"
          onClick={() => setPhotoTab('google')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 transition cursor-pointer ${
            photoTab === 'google'
              ? 'bg-[#FAF6EE] text-[#2B2623] shadow-xs'
              : 'text-[#6E655D] hover:text-[#2B2623]'
          }`}
        >
          <Cloud className="h-4 w-4" />
          Google Photos Picker Sign-In
        </button>
      </div>

      {photoTab === 'local' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="ink-box flex cursor-pointer flex-col items-center justify-center gap-2 border-dashed p-6 text-center transition hover:border-[#C85A32] hover:bg-[#FFFBF4]">
              <Upload className="h-6 w-6 text-[#C85A32]" />
              <span className="font-display text-sm font-semibold text-[#2B2623]">
                Select Photos or Album .ZIP
              </span>
              <span className="text-[11px] text-[#6E655D]">
                JPG, PNG, WebP, HEIC, .ZIP, or Takeout .json
              </span>
              <input
                type="file"
                multiple
                accept="image/*,.zip,.json"
                className="hidden"
                onChange={(e) => handleLocalPhotoFiles(e.target.files)}
              />
            </label>

            <label className="ink-box flex cursor-pointer flex-col items-center justify-center gap-2 border-dashed p-6 text-center transition hover:border-[#2D6A4F] hover:bg-[#FFFBF4]">
              <FolderUp className="h-6 w-6 text-[#2D6A4F]" />
              <span className="font-display text-sm font-semibold text-[#2B2623]">
                Select an Unzipped Folder
              </span>
              <span className="text-[11px] text-[#6E655D]">
                Imports every photo &amp; JSON inside the folder
              </span>
              <input
                type="file"
                multiple
                webkitdirectory=""
                className="hidden"
                onChange={(e) => handleLocalPhotoFiles(e.target.files)}
              />
            </label>
          </div>

          <p className="text-[11px] text-[#6E655D]">
            <strong>Tip:</strong> In Google Photos, open your holiday album → click the
            top-right <strong>⋮</strong> menu → <strong>Download all</strong>, then drop
            that <code>.zip</code> right here!
          </p>
        </div>
      ) : (
        <div className="ink-box space-y-3 p-5">
          {googleClientId ? (
            <>
              <p className="text-xs leading-relaxed text-[#5C534B]">
                Sign in with Google to open the official Google Photos Picker, choose your
                holiday photos, and import them directly into your local sketchbook. Photos
                pass through a relay that stores nothing. Google removes photo locations, so they are worked out from your Maps Timeline.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleStartGooglePicker}
                  disabled={Boolean(pickerAbortRef.current)}
                  className="flex items-center gap-2 rounded-lg bg-[#2563A6] px-4 py-2 text-xs font-semibold text-[#FAF6EE] hover:bg-[#1E5088] disabled:opacity-50 cursor-pointer"
                >
                  <Cloud className="h-4 w-4" />
                  Open Google Photos Picker
                </button>
                {pickerAbortRef.current && (
                  <button
                    type="button"
                    onClick={() => pickerAbortRef.current?.abort()}
                    className="rounded-lg border border-[#2B2623]/20 px-3 py-2 text-xs text-[#6E655D] hover:bg-[#EFE7D8] cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
              {pickerStatus && (
                <p className="text-xs font-medium text-[#2563A6]">{pickerStatus}</p>
              )}
              {pickerUrl && (
                <a
                  href={pickerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-xs font-semibold text-[#2563A6] underline"
                >
                  Google Photos didn&apos;t open? Click here
                </a>
              )}
              {pickerError && (
                <p className="rounded bg-red-50 p-2 text-xs text-red-700">{pickerError}</p>
              )}
            </>
          ) : (
            <div className="space-y-2.5 text-xs text-[#5C534B]">
              <p className="font-semibold text-[#2B2623]">
                Google Cloud OAuth Client ID not configured yet
              </p>
              <p>
                To use direct Google Photos Picker sign-in, add your Google Cloud OAuth
                2.0 Web Client ID in Settings (takes ~2 minutes with Google Photos Picker
                API enabled and <code>{window.location.origin}</code> as an authorized
                JavaScript origin).
              </p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="rounded-lg border border-[#2B2623]/25 bg-[#FAF6EE] px-3 py-1.5 font-medium text-[#2B2623] hover:bg-[#EFE7D8] cursor-pointer"
              >
                Open Settings to Add Client ID
              </button>
            </div>
          )}
        </div>
      )}

      {photoLoading && (
        <div className="flex items-center gap-2 text-xs text-[#6E655D]">
          <Loader2 className="h-4 w-4 animate-spin text-[#C85A32]" />
          <span>{photoProgress || 'Processing photos...'}</span>
        </div>
      )}

      {photoWarnings.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
          {photoWarnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </div>
      )}

      {photos.length > 0 && (
        <div className="rounded-xl border border-[#2D6A4F]/30 bg-[#E6F2EC]/70 p-4 text-xs text-[#1F4B38] space-y-1">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-sm">
              <CheckCircle2 className="h-4 w-4" />
              {photos.length} photos ready
            </span>
            <button
              type="button"
              onClick={onClearPhotos}
              className="text-[11px] underline opacity-75 hover:opacity-100 cursor-pointer"
            >
              Clear photos
            </button>
          </div>
          <p>
            {gpsPhotoCount} with GPS coordinates
            {photoDateSpan
              ? ` · Dates detected: ${photoDateSpan.min} → ${photoDateSpan.max}`
              : ''}
          </p>
        </div>
      )}
    </div>
  );
}
