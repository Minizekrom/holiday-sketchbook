import { useMemo, useRef, useState } from 'react';
import { CheckCircle2, Cloud, FolderUp, Loader2, Upload } from 'lucide-react';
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
      <div>
          <h3 className="text-lg font-bold">
            Your photos
          </h3>
          <p className="text-[15px] leading-normal text-muted">
            Each photo goes to the right day and stop by itself, using the time and place saved
            inside it.
          </p>
      </div>

      {/* Tab Switcher */}
      <div className="flex gap-2 rounded bg-wash p-1 text-[15px] font-medium">
        <button
          type="button"
          onClick={() => setPhotoTab('local')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded py-2 transition ${
            photoTab === 'local'
              ? 'bg-white text-ink'
              : 'text-muted hover:text-ink'
          }`}
        >
          <FolderUp className="h-4 w-4" />
          From this computer
        </button>
        <button
          type="button"
          onClick={() => setPhotoTab('google')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded py-2 transition ${
            photoTab === 'google'
              ? 'bg-white text-ink'
              : 'text-muted hover:text-ink'
          }`}
        >
          <Cloud className="h-4 w-4" />
          From Google Photos
        </button>
      </div>

      {photoTab === 'local' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col items-center justify-center gap-2 rounded border-2 border-dashed border-muted/50 p-6 text-center hover:border-act hover:bg-wash">
              <Upload className="h-6 w-6 text-act" />
              <span className="text-sm font-semibold text-ink">
                Choose photos or a ZIP
              </span>
              <span className="text-sm text-muted">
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

            <label className="flex flex-col items-center justify-center gap-2 rounded border-2 border-dashed border-muted/50 p-6 text-center hover:border-act hover:bg-wash">
              <FolderUp className="h-6 w-6 text-act" />
              <span className="text-sm font-semibold text-ink">
                Choose a folder
              </span>
              <span className="text-sm text-muted">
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

          <p className="text-sm text-muted">
            <strong>Tip:</strong> In Google Photos, open your holiday album → click the
            top-right <strong>⋮</strong> menu → <strong>Download all</strong>, then drop
            that <code>.zip</code> here.
          </p>
        </div>
      ) : (
        <div className="rounded border border-line space-y-3 p-5">
          {googleClientId ? (
            <>
              <p className="text-[15px] leading-normal text-muted">
                Sign in with Google to open the official Google Photos Picker, choose your
                holiday photos, and import them directly into your local sketchbook. Photos
                pass through a relay that stores nothing. Google removes photo locations, so they are worked out from your Maps Timeline.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleStartGooglePicker}
                  disabled={Boolean(pickerAbortRef.current)}
                  className="btn btn-primary"
                >
                  <Cloud className="h-4 w-4" />
                  Open Google Photos
                </button>
                {pickerAbortRef.current && (
                  <button
                    type="button"
                    onClick={() => pickerAbortRef.current?.abort()}
                    className="rounded border border-line px-3 py-2 text-[15px] text-muted hover:bg-wash"
                  >
                    Cancel
                  </button>
                )}
              </div>
              {pickerStatus && (
                <p className="text-[15px] font-medium text-act">{pickerStatus}</p>
              )}
              {pickerUrl && (
                <a
                  href={pickerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block text-[15px] font-semibold text-act underline"
                >
                  Google Photos didn&apos;t open? Click here
                </a>
              )}
              {pickerError && (
                <p className="rounded bg-red-50 p-2 text-[15px] text-red-700">{pickerError}</p>
              )}
            </>
          ) : (
            <div className="space-y-2.5 text-[15px] text-muted">
              <p className="font-semibold text-ink">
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
                className="btn"
              >
                Open Settings to Add Client ID
              </button>
            </div>
          )}
        </div>
      )}

      {photoLoading && (
        <div className="flex items-center gap-2 text-[15px] text-muted">
          <Loader2 className="h-4 w-4 animate-spin text-act" />
          <span>{photoProgress || 'Processing photos...'}</span>
        </div>
      )}

      {photoWarnings.length > 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-[15px] text-amber-900 space-y-1">
          {photoWarnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </div>
      )}

      {photos.length > 0 && (
        <div className="rounded border border-line bg-wash p-4 text-[15px] text-ink space-y-1">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-semibold text-sm">
              <CheckCircle2 className="h-4 w-4" />
              {photos.length} photos ready
            </span>
            <button
              type="button"
              onClick={onClearPhotos}
              className="text-sm underline opacity-75 hover:opacity-100"
            >
              Clear photos
            </button>
          </div>
          <p>
            {gpsPhotoCount} with a location
            {photoDateSpan
              ? `, taken ${photoDateSpan.min} to ${photoDateSpan.max}`
              : ''}
          </p>
        </div>
      )}
    </div>
  );
}
