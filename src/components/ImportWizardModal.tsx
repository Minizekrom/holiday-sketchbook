import { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
import { localizePhoto } from '../services/holidayTime';
import { assembleHolidayTrip } from '../services/tripAssembler';
import { PhotoImportPanel, photoDateRange } from './PhotoImportPanel';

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
  const [photos, setPhotos] = useState<SketchPhoto[]>([]);
  const [photoBlobs, setPhotoBlobs] = useState<Record<string, Blob>>({});

  // Step 3: Trip details state
  const [tripTitle, setTripTitle] = useState('');
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  const [autoGeocode, setAutoGeocode] = useState(settings.autoReverseGeocode);

  // Local dates, so the suggested range matches the days the photos will land on
  const photoDateSpan = useMemo(
    () => photoDateRange(photos.map((p) => localizePhoto(p, timeline?.utcOffsets ?? []))),
    [photos, timeline]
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
      utcOffsets: [],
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
          {/* Kept mounted so an import keeps running while other steps are open */}
          <div className={step === 2 ? '' : 'hidden'}>
            <PhotoImportPanel
              settings={settings}
              photos={photos}
              onAddPhotos={(added, blobs) => {
                setPhotos((prev) => [...prev, ...added]);
                setPhotoBlobs((prev) => ({ ...prev, ...blobs }));
              }}
              onClearPhotos={() => {
                setPhotos([]);
                setPhotoBlobs({});
              }}
              onOpenSettings={onOpenSettings}
            />
          </div>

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
