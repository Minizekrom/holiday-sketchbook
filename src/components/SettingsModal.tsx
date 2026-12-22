import { useState } from 'react';
import {
  Archive,
  CloudDownload,
  CloudUpload,
  Download,
  Loader2,
  RotateCcw,
  Save,
  Upload,
  X,
} from 'lucide-react';
import type { AppSettings, HolidayTrip } from '../types/sketchbook';
import { downloadFile, downloadTripBackup, parseTripBackupFile } from '../services/storage';
import { createTripBackup, restoreTripBackup } from '../services/tripBackup';

interface SettingsModalProps {
  settings: AppSettings;
  activeTrip: HolidayTrip | null;
  onSaveSettings: (next: AppSettings) => void;
  onImportTripBackup: (trip: HolidayTrip) => Promise<void>;
  onRestoreDemo: () => void;
  /** Google Drive has to wait for something else to finish */
  driveDisabled: boolean;
  onSaveOnline: () => void;
  onOpenOnline: () => void;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  activeTrip,
  onSaveSettings,
  onImportTripBackup,
  onRestoreDemo,
  driveDisabled,
  onSaveOnline,
  onOpenOnline,
  onClose,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const handleSave = () => {
    onSaveSettings(draft);
    onClose();
  };

  const handleSaveFullBackup = async () => {
    if (!activeTrip) return;
    setBackupError(null);
    setBackupBusy(true);
    setBackupStatus('Collecting photos...');
    try {
      const { file, missingCount } = await createTripBackup(activeTrip, (done, total) =>
        setBackupStatus(`Packing ${done} of ${total}...`)
      );
      const day = new Date().toLocaleDateString('en-CA');
      downloadFile(activeTrip, file, `-${day}.wandersketch.zip`);
      const size = file.size / 1e6;
      setBackupStatus(
        `Backup made (${size < 1000 ? `${Math.ceil(size)} MB` : `${(size / 1000).toFixed(1)} GB`}). Wait for the download to finish before closing the browser.`
      );
      if (missingCount > 0) {
        setBackupError(
          `${missingCount} photo(s) are no longer stored in this browser, so they are not in the backup.`
        );
      }
    } catch (err) {
      setBackupStatus(null);
      setBackupError(err instanceof Error ? err.message : 'Could not make the backup.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportBackup = async (file: File | undefined) => {
    if (!file) return;
    setBackupError(null);
    setBackupBusy(true);
    setBackupStatus('Opening backup...');
    try {
      const trip = /\.zip$/i.test(file.name)
        ? await restoreTripBackup(file, (done, total) =>
            setBackupStatus(`Restoring photos, ${done} of ${total}...`)
          )
        : await parseTripBackupFile(file);
      await onImportTripBackup(trip);
      onClose();
    } catch (err) {
      setBackupStatus(null);
      setBackupError(err instanceof Error ? err.message : 'Could not open the backup.');
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div
      className="modal-back z-[950]"
      onClick={() => {
        if (!backupBusy) onClose();
      }}
    >
      <div
        className="modal max-w-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line px-6 pt-4 pb-3">
          <h2 className="text-2xl">
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1.5 text-muted hover:bg-line"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-sm">
          <section className="space-y-3">
            <h3 className="text-lg font-bold">Google Drive</h3>
            <p className="text-[15px] leading-normal text-muted">
              Save a trip with its notes and photos to your own Google Drive, and open it on another
              computer. Nothing is sent until you press Save, and the app cannot see your other
              files.
            </p>
            <div className="flex flex-wrap gap-2">
              {activeTrip && !activeTrip.isDemo && (
                <button
                  type="button"
                  disabled={driveDisabled || backupBusy}
                  onClick={() => {
                    onSaveOnline();
                    onClose();
                  }}
                  className="btn btn-primary"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  Save to Google Drive
                </button>
              )}
              <button
                type="button"
                disabled={driveDisabled || backupBusy}
                onClick={() => {
                  onOpenOnline();
                  onClose();
                }}
                className="btn"
              >
                <CloudDownload className="h-3.5 w-3.5" />
                Open from Google Drive
              </button>
            </div>
          </section>

          {/* Backup & Demo */}
          <section className="space-y-3">
            <h3 className="text-lg font-bold">
              Backups
            </h3>
            <p className="text-[15px] leading-normal text-muted">
              A full backup is one file with the trip, your notes and every photo. Opening it makes a
              separate trip, here or on another computer.
            </p>
            <div className="flex flex-wrap gap-2">
              {activeTrip && (
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handleSaveFullBackup()}
                  className="btn btn-primary"
                >
                  <Archive className="h-3.5 w-3.5" />
                  Save full backup
                </button>
              )}
              {activeTrip && (
                <button
                  type="button"
                  onClick={() => downloadTripBackup(activeTrip)}
                  className="btn"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export without photos
                </button>
              )}

              <label
                className={`btn ${
                  backupBusy ? 'pointer-events-none opacity-45' : ''
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                Open a backup
                <input
                  type="file"
                  accept=".zip,.json,application/zip,application/json"
                  disabled={backupBusy}
                  className="hidden"
                  onChange={(e) => {
                    void handleImportBackup(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  onRestoreDemo();
                  onClose();
                }}
                className="btn"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restore the sample trip
              </button>
            </div>
            {backupStatus && (
              <p className="flex items-center gap-2 text-[15px] font-medium text-act">
                {backupBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {backupStatus}
              </p>
            )}
            {backupError && (
              <p className="rounded bg-red-50 p-2 text-[15px] text-red-700">{backupError}</p>
            )}
          </section>

          {/* Units & Geocoding */}
          <section className="space-y-3">
            <h3 className="text-lg font-bold">
              Preferences
            </h3>
            <div className="flex items-center justify-between rounded border border-line bg-white px-4 py-3">
              <span className="text-[15px] font-medium text-ink">Distances</span>
              <div className="flex rounded bg-wash p-0.5 text-[15px] font-semibold">
                {(['km', 'mi'] as const).map((unit) => (
                  <button
                    key={unit}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, distanceUnit: unit }))}
                    className={`rounded px-3 py-1 transition ${
                      draft.distanceUnit === unit
                        ? 'bg-ink text-white'
                        : 'text-muted'
                    }`}
                  >
                    {unit === 'km' ? 'Kilometres' : 'Miles'}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2.5 rounded border border-line bg-white px-4 py-3 text-[15px]">
              <input
                type="checkbox"
                checked={draft.autoReverseGeocode}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, autoReverseGeocode: e.target.checked }))
                }
                className="mt-0.5 accent-act"
              />
              <span>
                <strong>Auto-name unnamed Timeline stops</strong> using OpenStreetMap Nominatim
                when creating a new sketchbook.
              </span>
            </label>

            <label className="flex items-start gap-2.5 rounded border border-line bg-white px-4 py-3 text-[15px]">
              <input
                type="checkbox"
                checked={draft.autoMatchTransitLines}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, autoMatchTransitLines: e.target.checked }))
                }
                className="mt-0.5 accent-act"
              />
              <span>
                <strong>Find the real bus, train and tram lines</strong> for each ride using
                OpenStreetMap when creating a new sketchbook, and redraw rides on the real track.
                Only roughly where each ride starts, ends and passes is sent.
              </span>
            </label>
          </section>

          {/* Optional Gemini AI */}
          <section className="space-y-3">
              <h3 className="text-lg font-bold">
                Gemini (optional)
              </h3>
            <p className="text-[15px] leading-normal text-muted">
              Bring your own Gemini API key to write daily stories and photo captions. The key stays in
              this browser.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[15px] font-medium text-ink">
                  Gemini API key
                </label>
                <input
                  type="password"
                  value={draft.geminiApiKey}
                  onChange={(e) => setDraft((d) => ({ ...d, geminiApiKey: e.target.value }))}
                  placeholder="AIza..."
                  className="field"
                />
              </div>
              <div>
                <label className="mb-1 block text-[15px] font-medium text-ink">Model</label>
                <select
                  value={draft.geminiModel}
                  onChange={(e) => setDraft((d) => ({ ...d, geminiModel: e.target.value }))}
                  className="field"
                >
                  <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                  <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                </select>
              </div>
            </div>
          </section>

          {/* Optional Google Photos Picker OAuth */}
          <section className="space-y-3">
              <h3 className="text-lg font-bold">
                Google sign-in (optional)
              </h3>
            <p className="text-[15px] leading-normal text-muted">
              Already set up for this site, so you can leave this blank. To use your own Google Cloud
              project instead, create a Web OAuth Client ID in Google Cloud
              Console, enable the <strong>Google Photos Picker API</strong> and the{' '}
              <strong>Google Drive API</strong>, and add{' '}
              <code>{window.location.origin}</code> under Authorized JavaScript origins.
            </p>
            <div>
              <label className="mb-1 block text-[15px] font-medium text-ink">
                Google Cloud client ID
              </label>
              <input
                type="text"
                value={draft.googleClientId}
                onChange={(e) => setDraft((d) => ({ ...d, googleClientId: e.target.value }))}
                placeholder="1234567890-xxxx.apps.googleusercontent.com"
                className="field"
              />
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 border-t border-line px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="btn"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="btn btn-primary"
          >
            <Save className="h-3.5 w-3.5" />
            Save settings
          </button>
        </div>
      </div>
    </div>
  );
}
