import { useState } from 'react';
import {
  Cloud,
  Download,
  RotateCcw,
  Save,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { AppSettings, HolidayTrip } from '../types/sketchbook';
import { downloadTripBackup, parseTripBackupFile } from '../services/storage';

interface SettingsModalProps {
  settings: AppSettings;
  activeTrip: HolidayTrip | null;
  onSaveSettings: (next: AppSettings) => void;
  onImportTripBackup: (trip: HolidayTrip) => void;
  onRestoreDemo: () => void;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  activeTrip,
  onSaveSettings,
  onImportTripBackup,
  onRestoreDemo,
  onClose,
}: SettingsModalProps) {
  const [draft, setDraft] = useState<AppSettings>({ ...settings });
  const [backupError, setBackupError] = useState<string | null>(null);

  const handleSave = () => {
    onSaveSettings(draft);
    onClose();
  };

  const handleImportBackup = async (file: File | undefined) => {
    if (!file) return;
    setBackupError(null);
    try {
      const trip = await parseTripBackupFile(file);
      onImportTripBackup(trip);
      onClose();
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Could not import backup file.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[950] flex items-center justify-center bg-[#2B2623]/65 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="paper-surface flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border-2 border-[#2B2623]/25 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2B2623]/15 bg-[#F4EBDC] px-6 py-4">
          <h2 className="font-display text-2xl font-bold text-[#2B2623]">
            Sketchbook Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#6E655D] hover:bg-[#2B2623]/10 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-sm">
          {/* Units & Geocoding */}
          <section className="space-y-3">
            <h3 className="font-display text-base font-semibold text-[#2B2623]">
              Preferences
            </h3>
            <div className="flex items-center justify-between rounded-xl border border-[#2B2623]/15 bg-[#FAF6EE] px-4 py-3">
              <span className="text-xs font-medium text-[#2B2623]">Distance Units</span>
              <div className="flex rounded-lg bg-[#EFE7D8] p-0.5 text-xs font-semibold">
                {(['km', 'mi'] as const).map((unit) => (
                  <button
                    key={unit}
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, distanceUnit: unit }))}
                    className={`rounded-md px-3 py-1 transition cursor-pointer ${
                      draft.distanceUnit === unit
                        ? 'bg-[#2B2623] text-[#FAF6EE]'
                        : 'text-[#6E655D]'
                    }`}
                  >
                    {unit === 'km' ? 'Kilometres (km)' : 'Miles (mi)'}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-[#2B2623]/15 bg-[#FAF6EE] px-4 py-3 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={draft.autoReverseGeocode}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, autoReverseGeocode: e.target.checked }))
                }
                className="mt-0.5 accent-[#C85A32]"
              />
              <span>
                <strong>Auto-name unnamed Timeline stops</strong> using OpenStreetMap Nominatim
                when creating a new sketchbook.
              </span>
            </label>
          </section>

          {/* Optional Gemini AI */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#C85A32]" />
              <h3 className="font-display text-base font-semibold text-[#2B2623]">
                Optional Gemini AI Companion
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-[#6E655D]">
              Bring your own Gemini API key to auto-write warm daily travel journal summaries and
              Polaroid captions. Stored only in your browser&apos;s local IndexedDB.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-[#2B2623]">
                  Gemini API Key
                </label>
                <input
                  type="password"
                  value={draft.geminiApiKey}
                  onChange={(e) => setDraft((d) => ({ ...d, geminiApiKey: e.target.value }))}
                  placeholder="AIza..."
                  className="font-mono-ticket w-full rounded-lg border border-[#2B2623]/25 bg-[#FFFDF9] px-3 py-2 text-xs text-[#2B2623] focus:border-[#C85A32] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#2B2623]">Model</label>
                <select
                  value={draft.geminiModel}
                  onChange={(e) => setDraft((d) => ({ ...d, geminiModel: e.target.value }))}
                  className="w-full rounded-lg border border-[#2B2623]/25 bg-[#FFFDF9] px-2.5 py-2 text-xs text-[#2B2623]"
                >
                  <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                  <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                </select>
              </div>
            </div>
          </section>

          {/* Optional Google Photos Picker OAuth */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Cloud className="h-4 w-4 text-[#2563A6]" />
              <h3 className="font-display text-base font-semibold text-[#2B2623]">
                Optional Google Photos Picker Sign-In
              </h3>
            </div>
            <p className="text-xs leading-relaxed text-[#6E655D]">
              Optional — local album ZIP/folder upload already works with zero setup. If you want
              direct Google Photos Picker sign-in, create a Web OAuth Client ID in Google Cloud
              Console, enable <strong>Google Photos Picker API</strong>, and add{' '}
              <code>{window.location.origin}</code> under Authorized JavaScript origins.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#2B2623]">
                Google Cloud OAuth 2.0 Client ID
              </label>
              <input
                type="text"
                value={draft.googleClientId}
                onChange={(e) => setDraft((d) => ({ ...d, googleClientId: e.target.value }))}
                placeholder="1234567890-xxxx.apps.googleusercontent.com"
                className="font-mono-ticket w-full rounded-lg border border-[#2B2623]/25 bg-[#FFFDF9] px-3 py-2 text-xs text-[#2B2623] focus:border-[#2563A6] focus:outline-none"
              />
            </div>
          </section>

          {/* Backup & Demo */}
          <section className="space-y-3 border-t border-[#2B2623]/12 pt-4">
            <h3 className="font-display text-base font-semibold text-[#2B2623]">
              Backups &amp; Sample Trip
            </h3>
            <div className="flex flex-wrap gap-2">
              {activeTrip && (
                <button
                  type="button"
                  onClick={() => downloadTripBackup(activeTrip)}
                  className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3 py-2 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export Current Trip JSON
                </button>
              )}

              <label className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3 py-2 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] cursor-pointer">
                <Upload className="h-3.5 w-3.5" />
                Import Trip JSON
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => handleImportBackup(e.target.files?.[0])}
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  onRestoreDemo();
                  onClose();
                }}
                className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3 py-2 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restore Kansai Sample Trip
              </button>
            </div>
            {backupError && (
              <p className="rounded bg-red-50 p-2 text-xs text-red-700">{backupError}</p>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 border-t border-[#2B2623]/15 bg-[#F4EBDC] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-4 py-2 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="flex items-center gap-1.5 rounded-lg bg-[#2B2623] px-4 py-2 text-xs font-semibold text-[#FAF6EE] hover:bg-[#423B36] cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
