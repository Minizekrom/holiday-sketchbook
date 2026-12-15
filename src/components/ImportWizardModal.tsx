import { useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  FolderUp,
  Image as ImageIcon,
  Loader2,
  Map as MapIcon,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  HolidayTrip,
  ParsedTimelineData,
  SketchPhoto,
} from '../types/sketchbook';
import { parseTimelineFiles, toLocalDateKey } from '../services/timelineParser';
import { parsePhotoFiles } from '../services/photoParser';
import { assembleHolidayTrip } from '../services/tripAssembler';
import { importFromGooglePhotosPicker } from '../services/googlePhotosPicker';
import { DEFAULT_GOOGLE_CLIENT_ID } from '../config';

interface ImportWizardModalProps {
  settings: AppSettings;
  onClose: () => void;
  onOpenSettings: () => void;
  onTripCreated: (
    trip: HolidayTrip,
    photoBlobs: Record<string, Blob>,
    shouldAutoGeocode: boolean
  ) => void;
}

export function ImportWizardModal({
  settings,
  onClose,
  onOpenSettings,
  onTripCreated,
}: ImportWizardModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1: Timeline state
  const [timeline, setTimeline] = useState<ParsedTimelineData | null>(null);
  const [timelineFileNames, setTimelineFileNames] = useState<string[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [showExportHelp, setShowExportHelp] = useState(false);

  // Step 2: Photos state
  const [photoTab, setPhotoTab] = useState<'local' | 'google'>('local');
  const [photos, setPhotos] = useState<SketchPhoto[]>([]);
  const [photoBlobs, setPhotoBlobs] = useState<Record<string, Blob>>({});
  const [photoWarnings, setPhotoWarnings] = useState<string[]>([]);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoProgress, setPhotoProgress] = useState<string>('');
  const [pickerStatus, setPickerStatus] = useState<string>('');
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [pickerUrl, setPickerUrl] = useState<string | null>(null);
  const googleClientId = settings.googleClientId.trim() || DEFAULT_GOOGLE_CLIENT_ID;
  const pickerAbortRef = useRef<AbortController | null>(null);

  // Step 3: Trip details state
  const [tripTitle, setTripTitle] = useState('');
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  const [autoGeocode, setAutoGeocode] = useState(settings.autoReverseGeocode);

  const photoDateSpan = useMemo(() => {
    const dates = photos
      .map((p) => (p.takenAt ? toLocalDateKey(p.takenAt) : ''))
      .filter(Boolean)
      .sort();
    return dates.length > 0 ? { min: dates[0], max: dates[dates.length - 1] } : null;
  }, [photos]);

  const gpsPhotoCount = useMemo(
    () => photos.filter((p) => Boolean(p.coords)).length,
    [photos]
  );

  const handleTimelineFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setTimelineLoading(true);
    setTimelineError(null);
    try {
      const files = Array.from(fileList);
      const parsed = await parseTimelineFiles(files);
      if (
        parsed.stops.length === 0 &&
        parsed.routes.length === 0 &&
        parsed.pathPoints.length === 0
      ) {
        setTimelineError(
          'No timeline stops, routes, or GPS tracks were found in those files. Please select Google Maps Timeline.json, Takeout Semantic Location History JSON, or a .gpx file.'
        );
      } else {
        setTimeline(parsed);
        setTimelineFileNames(files.map((f) => f.name));
      }
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : 'Failed to parse timeline file.');
    } finally {
      setTimelineLoading(false);
    }
  };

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
      setPhotos((prev) => [...prev, ...result.photos]);
      setPhotoBlobs((prev) => ({ ...prev, ...result.blobs }));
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
      setPhotos((prev) => [...prev, ...res.photos]);
      setPhotoBlobs((prev) => ({ ...prev, ...res.blobs }));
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

  const goToStep3 = () => {
    // Smart default dates: prefer uploaded photo span, otherwise timeline span, otherwise today
    const today = toLocalDateKey(new Date().toISOString());
    if (!dateStart) {
      setDateStart(photoDateSpan?.min ?? timeline?.minDate ?? today);
    }
    if (!dateEnd) {
      setDateEnd(photoDateSpan?.max ?? timeline?.maxDate ?? today);
    }
    if (!tripTitle) {
      const refDate = photoDateSpan?.min ?? timeline?.minDate ?? today;
      const monthLabel = new Date(`${refDate}T12:00:00`).toLocaleDateString(undefined, {
        month: 'long',
        year: 'numeric',
      });
      setTripTitle(`Holiday Sketchbook — ${monthLabel}`);
    }
    setStep(3);
  };

  const handleCreate = () => {
    const start = dateStart || photoDateSpan?.min || timeline?.minDate || toLocalDateKey(new Date().toISOString());
    const end = dateEnd && dateEnd >= start ? dateEnd : start;

    const emptyTimeline: ParsedTimelineData = {
      stops: [],
      routes: [],
      pathPoints: [],
      detectedFormats: [],
    };

    const trip = assembleHolidayTrip({
      title: tripTitle.trim() || 'My Holiday Sketchbook',
      timeline: timeline ?? emptyTimeline,
      photos,
      dateStart: start,
      dateEnd: end,
    });

    onTripCreated(trip, photoBlobs, autoGeocode);
  };

  const canProceedToBuild = Boolean(timeline || photos.length > 0);

  return (
    <div
      className="fixed inset-0 z-[900] flex items-center justify-center bg-[#2B2623]/65 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="paper-surface flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border-2 border-[#2B2623]/25 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2B2623]/15 bg-[#F4EBDC] px-6 py-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-[#2B2623]">
              Create a Holiday Sketchbook
            </h2>
            <p className="text-xs text-[#6E655D]">
              100% private in your browser — your files never leave your device unless you use optional Gemini AI.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#6E655D] hover:bg-[#2B2623]/10 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center gap-2 border-b border-[#2B2623]/12 bg-[#FAF6EE] px-6 py-3 text-xs">
          {[
            { num: 1 as const, label: '1. Maps Timeline' },
            { num: 2 as const, label: '2. Holiday Photos' },
            { num: 3 as const, label: '3. Dates & Sketch' },
          ].map((item) => (
            <button
              key={item.num}
              type="button"
              onClick={() => (item.num === 3 ? goToStep3() : setStep(item.num))}
              className={`rounded-full px-3 py-1 font-medium transition cursor-pointer ${
                step === item.num
                  ? 'bg-[#2B2623] text-[#FAF6EE]'
                  : 'bg-[#EFE7D8] text-[#6E655D] hover:text-[#2B2623]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* STEP 1: GOOGLE MAPS TIMELINE */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-[#E6F2EC] p-2.5 text-[#2D6A4F]">
                  <MapIcon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-semibold text-[#2B2623]">
                    Upload Google Maps Timeline Data
                  </h3>
                  <p className="text-xs leading-relaxed text-[#6E655D]">
                    Supports modern on-device <code>Timeline.json</code> (Android &amp; iPhone),
                    Google Takeout monthly JSONs (<code>2024_OCTOBER.json</code>),{' '}
                    <code>Records.json</code>, and <code>.gpx</code> tracks. You can select
                    multiple files at once.
                  </p>
                </div>
              </div>

              <label className="ink-box flex cursor-pointer flex-col items-center justify-center gap-2 border-dashed p-8 text-center transition hover:border-[#C85A32] hover:bg-[#FFFBF4]">
                <Upload className="h-7 w-7 text-[#C85A32]" />
                <span className="font-display text-base font-semibold text-[#2B2623]">
                  Drop Timeline.json or click to browse
                </span>
                <span className="text-xs text-[#6E655D]">
                  JSON or GPX files · Multiple monthly files supported
                </span>
                <input
                  type="file"
                  multiple
                  accept=".json,.gpx,application/json"
                  className="hidden"
                  onChange={(e) => handleTimelineFiles(e.target.files)}
                />
              </label>

              {timelineLoading && (
                <div className="flex items-center gap-2 text-sm text-[#6E655D]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#C85A32]" />
                  Parsing Google Maps Timeline data...
                </div>
              )}

              {timelineError && (
                <div className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  {timelineError}
                </div>
              )}

              {timeline && (
                <div className="rounded-xl border border-[#2D6A4F]/30 bg-[#E6F2EC]/70 p-4 text-xs text-[#1F4B38] space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <CheckCircle2 className="h-4 w-4" />
                    Loaded {timelineFileNames.join(', ')}
                  </div>
                  <p>
                    Found <strong>{timeline.stops.length.toLocaleString()}</strong> stops,{' '}
                    <strong>{timeline.routes.length.toLocaleString()}</strong> route/transit legs,
                    and <strong>{timeline.pathPoints.length.toLocaleString()}</strong> GPS path
                    points.
                  </p>
                  {timeline.minDate && timeline.maxDate && (
                    <p className="font-mono-ticket text-[11px]">
                      Timeline span: {timeline.minDate} → {timeline.maxDate} (we&apos;ll filter
                      to just your holiday dates in Step 3!)
                    </p>
                  )}
                </div>
              )}

              {/* Collapsible Export Guide */}
              <div className="rounded-xl border border-[#2B2623]/15 bg-[#F6EFE2] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowExportHelp((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-[#2B2623] cursor-pointer"
                >
                  <span>How do I export my Google Maps Timeline?</span>
                  {showExportHelp ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>
                {showExportHelp && (
                  <div className="space-y-2 border-t border-[#2B2623]/10 px-4 py-3 text-xs leading-relaxed text-[#5C534B]">
                    <p>
                      <strong>Android:</strong> Settings → Location → Location services → Timeline →
                      <em> Export Timeline data</em> (saves <code>Timeline.json</code>).
                    </p>
                    <p>
                      <strong>iPhone:</strong> Open Google Maps → Profile picture → Your Timeline →
                      (•••) → Location &amp; privacy settings → <em>Export Timeline data</em>.
                    </p>
                    <p>
                      <strong>Older Google Takeout:</strong> Download <em>Location History (Timeline)</em>{' '}
                      from <code>takeout.google.com</code> and upload the monthly files inside{' '}
                      <code>Semantic Location History/</code>.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 2: GOOGLE PHOTOS */}
          {step === 2 && (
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
                        pass through a relay that stores nothing. Google removes photo locations,
                        so they are matched to your stops by time.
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
                      onClick={() => {
                        setPhotos([]);
                        setPhotoBlobs({});
                      }}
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
          )}

          {/* STEP 3: NAME & FILTER DATES */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-[#E8F0F8] p-2.5 text-[#2563A6]">
                  <Calendar className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-semibold text-[#2B2623]">
                    Name Your Holiday &amp; Choose Date Range
                  </h3>
                  <p className="text-xs leading-relaxed text-[#6E655D]">
                    We filter your Google Maps Timeline to just your holiday dates so everyday
                    commutes stay out of your sketchbook.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#2B2623]">
                    Holiday Title
                  </label>
                  <input
                    type="text"
                    value={tripTitle}
                    onChange={(e) => setTripTitle(e.target.value)}
                    placeholder="e.g. Summer in Italy, Kyoto Autumn Adventure"
                    className="w-full rounded-lg border border-[#2B2623]/25 bg-[#FFFDF9] px-3 py-2 text-sm text-[#2B2623] focus:border-[#C85A32] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#2B2623]">
                      Holiday Start Date
                    </label>
                    <input
                      type="date"
                      value={dateStart}
                      onChange={(e) => setDateStart(e.target.value)}
                      className="font-mono-ticket w-full rounded-lg border border-[#2B2623]/25 bg-[#FFFDF9] px-3 py-2 text-sm text-[#2B2623] focus:border-[#C85A32] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#2B2623]">
                      Holiday End Date
                    </label>
                    <input
                      type="date"
                      value={dateEnd}
                      min={dateStart}
                      onChange={(e) => setDateEnd(e.target.value)}
                      className="font-mono-ticket w-full rounded-lg border border-[#2B2623]/25 bg-[#FFFDF9] px-3 py-2 text-sm text-[#2B2623] focus:border-[#C85A32] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Quick preset chips */}
                <div className="flex flex-wrap gap-2 text-xs">
                  {photoDateSpan && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateStart(photoDateSpan.min);
                        setDateEnd(photoDateSpan.max);
                      }}
                      className="rounded-full border border-[#C85A32]/35 bg-[#F9ECE6] px-3 py-1 text-[#C85A32] hover:bg-[#F3DDD2] cursor-pointer"
                    >
                      Use Photo Dates ({photoDateSpan.min} → {photoDateSpan.max})
                    </button>
                  )}
                  {timeline?.minDate && timeline?.maxDate && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateStart(timeline.minDate!);
                        setDateEnd(timeline.maxDate!);
                      }}
                      className="rounded-full border border-[#2D6A4F]/35 bg-[#E6F2EC] px-3 py-1 text-[#2D6A4F] hover:bg-[#D5E9DF] cursor-pointer"
                    >
                      Use Full Timeline ({timeline.minDate} → {timeline.maxDate})
                    </button>
                  )}
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-[#2B2623]/15 bg-[#F6EFE2] p-3 text-xs text-[#2B2623] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoGeocode}
                    onChange={(e) => setAutoGeocode(e.target.checked)}
                    className="mt-0.5 accent-[#C85A32]"
                  />
                  <span>
                    <strong>Auto-name unnamed coordinates via OpenStreetMap</strong> — Recommended
                    for modern on-device <code>Timeline.json</code> files which store GPS
                    coordinates without place names.
                  </span>
                </label>

                {!canProceedToBuild && (
                  <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                    Add at least a Google Maps Timeline file or some holiday photos in Steps 1–2 to
                    build your sketchbook.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between border-t border-[#2B2623]/15 bg-[#F4EBDC] px-6 py-3.5">
          <div>
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-4 py-2 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] cursor-pointer"
              >
                Back
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {step === 1 && (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="rounded-lg bg-[#2B2623] px-5 py-2 text-xs font-semibold text-[#FAF6EE] hover:bg-[#423B36] cursor-pointer"
              >
                {timeline ? 'Next: Add Photos' : 'Skip Timeline for Now'}
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                onClick={goToStep3}
                className="rounded-lg bg-[#2B2623] px-5 py-2 text-xs font-semibold text-[#FAF6EE] hover:bg-[#423B36] cursor-pointer"
              >
                Next: Choose Dates
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                disabled={!canProceedToBuild || !dateStart}
                onClick={handleCreate}
                className="flex items-center gap-1.5 rounded-lg bg-[#C85A32] px-5 py-2 text-xs font-semibold text-[#FAF6EE] shadow-xs hover:bg-[#B24C27] disabled:opacity-45 cursor-pointer"
              >
                <Sparkles className="h-4 w-4" />
                Create My Sketchbook
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
