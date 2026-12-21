import { useCallback, useMemo, useState } from 'react';
import {
  Camera,
  Compass,
  MapPin,
  Sparkles,
  TrainFront,
} from 'lucide-react';
import type {
  SketchbookDay,
  SketchPhoto,
  TimelineRoute,
  TimelineStop,
  WeatherSticker,
} from '../types/sketchbook';
import {
  formatDistance,
  formatFriendlyDate,
  TRANSPORT_META,
  WEATHER_STICKERS,
} from '../utils/transportMeta';
import { useStableCallback } from '../hooks/useStableCallback';
import { DraftField } from './DraftField';
import { SketchMap } from './SketchMap';
import { StopCard } from './StopCard';
import { TransitLegCard } from './TransitLegCard';
import { PolaroidCard } from './PolaroidCard';
import { PhotoLightbox } from './PhotoLightbox';

interface DaySpreadProps {
  day: SketchbookDay;
  photos: Record<string, SketchPhoto>;
  photoUrls: Record<string, string>;
  distanceUnit: 'km' | 'mi';
  hasGeminiKey: boolean;
  geocodingActive: boolean;
  /** Stop naming or line matching is running; both rewrite the trip */
  lookupBusy: boolean;
  /** Bus, train and tram rides in the trip not yet matched to a real line */
  pendingLineCount: number;
  onMatchLines: () => void;
  onFindLine: (routeId: string) => void;
  onUpdateDay: (patch: Partial<SketchbookDay>) => void;
  onUpdateStop: (stopId: string, patch: Partial<TimelineStop>) => void;
  onUpdateRoute: (routeId: string, patch: Partial<TimelineRoute>) => void;
  onUpdatePhotoCaption: (photoId: string, caption: string) => void;
  onReassignPhotoStop: (photoId: string, stopId: string | null) => void;
  onGeocodeUnnamed: () => void;
  onGenerateAiJournal: () => Promise<void>;
  onGenerateAiCaption: (photoId: string) => Promise<void>;
}

export function DaySpread({
  day,
  photos,
  photoUrls,
  distanceUnit,
  hasGeminiKey,
  geocodingActive,
  lookupBusy,
  pendingLineCount,
  onMatchLines,
  onFindLine,
  onUpdateDay,
  onUpdateStop,
  onUpdateRoute,
  onUpdatePhotoCaption,
  onReassignPhotoStop,
  onGeocodeUnnamed,
  onGenerateAiJournal,
  onGenerateAiCaption,
}: DaySpreadProps) {
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [lightboxPhotoId, setLightboxPhotoId] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  const [trackedDate, setTrackedDate] = useState(day.date);
  if (day.date !== trackedDate) {
    setTrackedDate(day.date);
    setSelectedEntryId(null);
  }

  // Stable callbacks let unchanged cards skip redrawing
  const toggleEntry = useCallback(
    (id: string) => setSelectedEntryId((prev) => (prev === id ? null : id)),
    []
  );
  const updateStop = useStableCallback(onUpdateStop);
  const updateRoute = useStableCallback(onUpdateRoute);
  const findLine = useStableCallback(onFindLine);

  const dayStops = useMemo(
    () =>
      day.entries
        .filter((e): e is { kind: 'stop'; stop: TimelineStop } => e.kind === 'stop')
        .map((e) => e.stop),
    [day.entries]
  );

  const unnamedCount = useMemo(
    () => dayStops.filter((s) => s.isUnnamed).length,
    [dayStops]
  );

  const allDayPhotoIds = useMemo(() => {
    const ids: string[] = [];
    for (const s of dayStops) ids.push(...s.photoIds);
    ids.push(...day.unmatchedPhotoIds);
    return ids;
  }, [dayStops, day.unmatchedPhotoIds]);

  const lightboxIndex = lightboxPhotoId ? allDayPhotoIds.indexOf(lightboxPhotoId) : -1;

  const handleAiJournal = async () => {
    setAiBusy(true);
    try {
      await onGenerateAiJournal();
    } finally {
      setAiBusy(false);
    }
  };

  let runningStopNumber = 0;

  return (
    <div className="paper-surface mx-auto max-w-7xl rounded-2xl border border-[#2B2623]/20 shadow-xl">
      {/* Day Banner Header */}
      <header className="rounded-t-2xl border-b border-[#2B2623]/15 bg-[#F5EDE0]/90 px-5 py-4 sm:px-8">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-4">
            <div className="transit-stamp flex shrink-0 flex-col items-center justify-center rounded-lg bg-[#FAF6EE] px-3 py-1.5 text-[#C85A32] -rotate-2">
              <span className="font-mono-ticket text-[10px] font-semibold uppercase tracking-widest">
                Day
              </span>
              <span className="font-display text-2xl font-bold leading-none">
                {String(day.dayNumber).padStart(2, '0')}
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#6E655D]">
                <span className="font-mono-ticket font-medium uppercase tracking-wide">
                  {formatFriendlyDate(day.date)}
                </span>
                <span>·</span>
                <span>{day.stats.stopCount} stops</span>
                <span>·</span>
                <span>{formatDistance(day.stats.totalDistanceMeters, distanceUnit)}</span>
                {day.stats.photoCount > 0 && (
                  <>
                    <span>·</span>
                    <span>{day.stats.photoCount} photos</span>
                  </>
                )}
              </div>

              <DraftField
                key={`${day.date}|${day.title}`}
                value={day.title}
                onCommit={(title) => {
                  const trimmed = title.trim();
                  if (trimmed) onUpdateDay({ title: trimmed });
                }}
                ariaLabel="Day title"
                className="font-display mt-0.5 w-full bg-transparent text-2xl font-bold text-[#2B2623] focus:border-b focus:border-[#C85A32] focus:outline-none sm:text-3xl"
              />
            </div>
          </div>

          {/* Right Header Controls: Weather Stamp + AI + Reverse Geocode */}
          <div className="no-print flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-full border border-[#2B2623]/15 bg-[#FAF6EE] px-2 py-1">
              {WEATHER_STICKERS.map((w) => {
                const active = day.weatherSticker === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    title={w.label}
                    onClick={() =>
                      onUpdateDay({
                        weatherSticker: active ? undefined : (w.id as WeatherSticker),
                      })
                    }
                    className={`rounded-full px-1.5 py-0.5 text-sm transition cursor-pointer ${
                      active
                        ? 'bg-[#EFE2CA] scale-110 ring-1 ring-[#C85A32]/40'
                        : 'opacity-50 hover:opacity-100'
                    }`}
                  >
                    {w.emoji}
                  </button>
                );
              })}
            </div>

            {unnamedCount > 0 && (
              <button
                type="button"
                disabled={lookupBusy}
                onClick={onGeocodeUnnamed}
                className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3 py-1.5 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] disabled:opacity-50 cursor-pointer"
              >
                <MapPin className="h-3.5 w-3.5 text-[#2D6A4F]" />
                <span>
                  {geocodingActive ? 'Naming places...' : `Auto-name ${unnamedCount} stops`}
                </span>
              </button>
            )}

            {pendingLineCount > 0 && (
              <button
                type="button"
                disabled={lookupBusy}
                onClick={onMatchLines}
                title="Look up which real bus, train or tram line each ride was, on OpenStreetMap"
                className="flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3 py-1.5 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] disabled:opacity-50 cursor-pointer"
              >
                <TrainFront className="h-3.5 w-3.5 text-[#2563A6]" />
                <span>
                  Find lines for {pendingLineCount} {pendingLineCount === 1 ? 'ride' : 'rides'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={aiBusy}
              onClick={handleAiJournal}
              title={
                hasGeminiKey
                  ? 'Write journal summary & stop notes with Gemini'
                  : 'Add Gemini API key in Settings to use AI journaling'
              }
              className="flex items-center gap-1.5 rounded-lg border border-[#C85A32]/35 bg-[#C85A32] px-3 py-1.5 text-xs font-medium text-[#FAF6EE] shadow-xs hover:bg-[#B24C27] disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{aiBusy ? 'Sketching...' : 'Sketch Journal with Gemini'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Open Notebook Two-Column Spread */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* LEFT PAGE: Map, Transport Stamp Ledger & Field Journal */}
        <section className="space-y-5 p-5 sm:p-7 lg:col-span-5 lg:border-r lg:border-[#2B2623]/12">
          <div className="space-y-5">
            <SketchMap
              entries={day.entries}
              photos={photos}
              photoUrls={photoUrls}
              unmatchedPhotoIds={day.unmatchedPhotoIds}
              rawPathPoints={day.rawPathPoints}
              selectedEntryId={selectedEntryId}
              onSelectEntry={toggleEntry}
              onSelectPhoto={setLightboxPhotoId}
              distanceUnit={distanceUnit}
            />

            {/* Transport Stamp Breakdown for this day */}
            {day.stats.modesUsed.length > 0 && (
              <div className="ink-box p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs uppercase tracking-wider text-[#6E655D] font-mono-ticket">
                  <span className="flex items-center gap-1.5">
                    <Compass className="h-3.5 w-3.5 text-[#C85A32]" />
                    How I Got Around
                  </span>
                  <span className="font-semibold text-[#2B2623]">
                    {formatDistance(day.stats.totalDistanceMeters, distanceUnit)} total
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {day.stats.modesUsed.map((mode) => {
                    const meta = TRANSPORT_META[mode];
                    const dist = day.stats.distanceByMode[mode] ?? 0;
                    return (
                      <div
                        key={mode}
                        className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs"
                        style={{
                          borderColor: `${meta.color}40`,
                          backgroundColor: meta.softBg,
                          color: meta.color,
                        }}
                      >
                        <span>{meta.emoji}</span>
                        <span className="font-semibold">{meta.shortLabel}</span>
                        <span className="font-mono-ticket text-[11px] opacity-85">
                          {formatDistance(dist, distanceUnit)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Daily Field Journal Card */}
            <div className="ink-box p-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#2B2623]">
                  Field Journal Notes
                </h2>
                <span className="font-hand text-sm text-[#6E655D]">
                  Day {day.dayNumber} reflections
                </span>
              </div>
              <DraftField
                key={`${day.date}|${day.summary}`}
                multiline
                rows={4}
                value={day.summary}
                onCommit={(summary) => onUpdateDay({ summary })}
                placeholder="Write the story of your day..."
                className="notebook-ruled w-full resize-y rounded-lg border border-[#2B2623]/12 px-3 py-1.5 text-sm text-[#2B2623] focus:border-[#C85A32]/50 focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* RIGHT PAGE: Chronological Itinerary Spine */}
        <section className="p-5 sm:p-7 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-[#2B2623]">
              Day-by-Day Route &amp; Stops
            </h2>
            <span className="font-hand text-lg text-[#6E655D]">
              Click any stop or transit leg to spotlight it on the map
            </span>
          </div>

          {day.entries.length === 0 ? (
            <div className="ink-box p-8 text-center text-sm text-[#6E655D]">
              No Google Maps Timeline stops or routes were recorded on {formatFriendlyDate(day.date)}.
              {day.unmatchedPhotoIds.length > 0 &&
                ' Your photos from this day are pinned below!'}
            </div>
          ) : (
            <div className="relative space-y-2 before:pointer-events-none before:absolute before:left-[15px] before:top-6 before:bottom-6 before:border-l-2 before:border-dashed before:border-[#2B2623]/20">
              {day.entries.map((entry) => {
                if (entry.kind === 'stop') {
                  runningStopNumber++;
                  return (
                    <StopCard
                      key={entry.stop.id}
                      stop={entry.stop}
                      stopNumber={runningStopNumber}
                      photos={photos}
                      photoUrls={photoUrls}
                      isSelected={selectedEntryId === entry.stop.id}
                      onSelect={toggleEntry}
                      onSelectPhoto={setLightboxPhotoId}
                      onUpdateStop={updateStop}
                    />
                  );
                }

                return (
                  <TransitLegCard
                    key={entry.route.id}
                    route={entry.route}
                    distanceUnit={distanceUnit}
                    isSelected={selectedEntryId === entry.route.id}
                    onSelect={toggleEntry}
                    onUpdateRoute={updateRoute}
                    lookupBusy={lookupBusy}
                    onFindLine={findLine}
                  />
                );
              })}
            </div>
          )}

          {/* Unmatched / Along-the-Way Snapshots */}
          {day.unmatchedPhotoIds.length > 0 && (
            <div className="mt-8 border-t border-dashed border-[#2B2623]/20 pt-6">
              <div className="mb-4 flex items-center gap-2">
                <Camera className="h-4 w-4 text-[#C85A32]" />
                <h3 className="font-display text-lg font-semibold text-[#2B2623]">
                  Snapshots Along the Way
                </h3>
                <span className="font-hand text-base text-[#6E655D]">
                  (click any Polaroid to caption or pin to a stop)
                </span>
              </div>
              <div className="flex flex-wrap gap-5">
                {day.unmatchedPhotoIds.map((pid) => {
                  const p = photos[pid];
                  if (!p) return null;
                  return (
                    <div key={pid} className="polaroid-cell">
                      <PolaroidCard photo={p} url={photoUrls[pid]} onSelect={setLightboxPhotoId} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Photo Lightbox */}
      {lightboxIndex >= 0 && (
        <PhotoLightbox
          photoIds={allDayPhotoIds}
          currentIndex={lightboxIndex}
          photos={photos}
          photoUrls={photoUrls}
          dayStops={dayStops}
          onClose={() => setLightboxPhotoId(null)}
          onNavigate={(idx) => setLightboxPhotoId(allDayPhotoIds[idx] ?? null)}
          onUpdateCaption={onUpdatePhotoCaption}
          onReassignStop={onReassignPhotoStop}
          onGenerateAiCaption={onGenerateAiCaption}
          hasGeminiKey={hasGeminiKey}
        />
      )}
    </div>
  );
}
