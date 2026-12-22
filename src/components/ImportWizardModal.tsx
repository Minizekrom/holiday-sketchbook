import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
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
      className="modal-back z-[900]"
      onClick={onClose}
    >
      <div
        className="modal max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-line px-6 pt-4 pb-3">
          <div>
            <h2 className="text-2xl">
              New holiday
            </h2>
            <p className="text-[15px] text-muted">
              Your files stay in this browser unless you save the trip to your Google Drive. Only rough locations go to OpenStreetMap, to name places and find train and bus lines.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1.5 text-muted hover:bg-line"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center gap-2 border-b border-line bg-white px-6 py-3 text-[15px]">
          {[
            { num: 1 as const, label: '1. Timeline' },
            { num: 2 as const, label: '2. Photos' },
            { num: 3 as const, label: '3. Dates' },
          ].map((item) => (
            <button
              key={item.num}
              type="button"
              onClick={() => (item.num === 3 ? goToStep3() : setStep(item.num))}
              className={`rounded-full px-3 py-1 font-medium transition ${
                step === item.num
                  ? 'bg-ink text-white'
                  : 'bg-wash text-muted hover:text-ink'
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
              <div>
                  <h3 className="text-lg font-bold">
                    Your Google Maps Timeline
                  </h3>
                  <p className="text-[15px] leading-normal text-muted">
                    Supports modern on-device <code>Timeline.json</code> (Android &amp; iPhone),
                    Google Takeout monthly JSONs (<code>2024_OCTOBER.json</code>),{' '}
                    <code>Records.json</code>, and <code>.gpx</code> tracks. You can select
                    multiple files at once.
                  </p>
              </div>

              <label className="flex flex-col items-center justify-center gap-2 rounded border-2 border-dashed border-muted/50 p-8 text-center hover:border-act hover:bg-wash">
                <Upload className="h-7 w-7 text-act" />
                <span className="text-lg font-bold">
                  Choose Timeline files
                </span>
                <span className="text-[15px] text-muted">
                  JSON or GPX, one or several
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
                <div className="flex items-center gap-2 text-sm text-muted">
                  <Loader2 className="h-4 w-4 animate-spin text-act" />
                  Reading your Timeline...
                </div>
              )}

              {timelineError && (
                <div className="rounded border border-red-300 bg-red-50 px-3.5 py-2.5 text-[15px] text-red-800">
                  {timelineError}
                </div>
              )}

              {timeline && (
                <div className="rounded border border-line bg-wash p-4 text-[15px] text-ink space-y-1.5">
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
                    <p className="text-sm">
                      It covers {timeline.minDate} to {timeline.maxDate}. You choose your holiday dates in
                      step 3.
                    </p>
                  )}
                </div>
              )}

              {/* Collapsible Export Guide */}
              <div className="rounded border border-line bg-wash overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowExportHelp((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[15px] font-semibold text-ink"
                >
                  <span>How do I export my Google Maps Timeline?</span>
                  {showExportHelp ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>
                {showExportHelp && (
                  <div className="space-y-2 border-t border-ink/10 px-4 py-3 text-[15px] leading-normal text-muted">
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
              <div>
                  <h3 className="text-lg font-bold">
                    Name and dates
                  </h3>
                  <p className="text-[15px] leading-normal text-muted">
                    We filter your Google Maps Timeline to just your holiday dates so everyday
                    commutes stay out of your sketchbook.
                  </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-[15px] font-semibold text-ink">
                    Title
                  </label>
                  <input
                    type="text"
                    value={tripTitle}
                    onChange={(e) => setTripTitle(e.target.value)}
                    placeholder="e.g. Summer in Italy, Kyoto Autumn Adventure"
                    className="field"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[15px] font-semibold text-ink">
                      First day
                    </label>
                    <input
                      type="date"
                      value={dateStart}
                      onChange={(e) => setDateStart(e.target.value)}
                      className="field"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[15px] font-semibold text-ink">
                      Last day
                    </label>
                    <input
                      type="date"
                      value={dateEnd}
                      min={dateStart}
                      onChange={(e) => setDateEnd(e.target.value)}
                      className="field"
                    />
                  </div>
                </div>

                {/* Quick preset chips */}
                <div className="flex flex-wrap gap-2 text-[15px]">
                  {photoDateSpan && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateStart(photoDateSpan.min);
                        setDateEnd(photoDateSpan.max);
                      }}
                      className="rounded-full border border-line bg-wash px-3 py-1 text-act hover:bg-wash"
                    >
                      Use photo dates, {photoDateSpan.min} to {photoDateSpan.max}
                    </button>
                  )}
                  {timeline?.minDate && timeline?.maxDate && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateStart(timeline.minDate!);
                        setDateEnd(timeline.maxDate!);
                      }}
                      className="rounded-full border border-line bg-wash px-3 py-1 text-act hover:bg-line"
                    >
                      Use the whole Timeline, {timeline.minDate} to {timeline.maxDate}
                    </button>
                  )}
                </div>

                <label className="flex items-start gap-2.5 rounded border border-line bg-wash p-3 text-[15px] text-ink">
                  <input
                    type="checkbox"
                    checked={autoGeocode}
                    onChange={(e) => setAutoGeocode(e.target.checked)}
                    className="mt-0.5 accent-act"
                  />
                  <span>
                    <strong>Auto-name unnamed coordinates via OpenStreetMap</strong> — Recommended
                    for modern on-device <code>Timeline.json</code> files which store GPS
                    coordinates without place names.
                  </span>
                </label>

                {!canProceedToBuild && (
                  <p className="rounded border border-amber-300 bg-amber-50 p-3 text-[15px] text-amber-900">
                    Add at least a Google Maps Timeline file or some holiday photos in Steps 1–2 to
                    build your sketchbook.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between border-t border-line px-6 py-3.5">
          <div>
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="btn"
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
                className="btn btn-primary"
              >
                {timeline ? 'Next: photos' : 'Skip the Timeline'}
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                onClick={goToStep3}
                className="btn btn-primary"
              >
                Next: dates
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                disabled={!canProceedToBuild || !dateStart}
                onClick={handleCreate}
                className="btn btn-primary"
              >
                <Sparkles className="h-4 w-4" />
                Create holiday
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
