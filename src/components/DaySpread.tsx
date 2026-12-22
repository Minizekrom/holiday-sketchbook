import { useCallback, useMemo, useState } from 'react';
import type {
  SketchbookDay,
  SketchPhoto,
  TimelineRoute,
  TimelineStop,
} from '../types/sketchbook';
import { formatDistance, formatLongDate, WEATHER_STICKERS } from '../utils/transportMeta';
import { trackBeside } from '../utils/track';
import { useStableCallback } from '../hooks/useStableCallback';
import { DraftField } from './DraftField';
import { SketchMap } from './SketchMap';
import { StopCard } from './StopCard';
import { TransitLegCard } from './TransitLegCard';
import { PolaroidCard } from './PolaroidCard';
import { PhotoLightbox } from './PhotoLightbox';

interface DaySpreadProps {
  day: SketchbookDay;
  previousDay?: SketchbookDay;
  nextDay?: SketchbookDay;
  photos: Record<string, SketchPhoto>;
  photoUrls: Record<string, string>;
  distanceUnit: 'km' | 'mi';
  hasGeminiKey: boolean;
  geocodingActive: boolean;
  /** Stop naming or line matching is running; both rewrite the trip */
  lookupBusy: boolean;
  /** Bus, train and tram rides in the trip not yet matched to a real line */
  pendingLineCount: number;
  onPrevious: () => void;
  onNext: () => void;
  onMatchLines: () => void;
  onFindLine: (routeId: string) => void;
  /** Looks for a change of line in a ride the user says had one */
  onFindChanges: (routeId: string) => void;
  /** Splits a ride with a change of line the way the user says it went */
  onChooseWay: (rideId: string, wayId: string) => void;
  /** Puts a ride split at a change of line back as it was recorded */
  onPutBackRide: (rideId: string) => void;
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
  previousDay,
  nextDay,
  photos,
  photoUrls,
  distanceUnit,
  hasGeminiKey,
  geocodingActive,
  lookupBusy,
  pendingLineCount,
  onPrevious,
  onNext,
  onMatchLines,
  onFindLine,
  onFindChanges,
  onChooseWay,
  onPutBackRide,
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
  const [choosingWeather, setChoosingWeather] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  const [trackedDate, setTrackedDate] = useState(day.date);
  if (day.date !== trackedDate) {
    setTrackedDate(day.date);
    setSelectedEntryId(null);
    setChoosingWeather(false);
  }

  // Stable callbacks let unchanged cards skip redrawing
  const toggleEntry = useCallback(
    (id: string) => setSelectedEntryId((prev) => (prev === id ? null : id)),
    []
  );
  const updateStop = useStableCallback(onUpdateStop);
  const updateRoute = useStableCallback(onUpdateRoute);
  const findLine = useStableCallback(onFindLine);
  const findChanges = useStableCallback(onFindChanges);
  const pickWay = useStableCallback(onChooseWay);
  const putBack = useStableCallback(onPutBackRide);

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

  const weather = WEATHER_STICKERS.find((w) => w.id === day.weatherSticker);
  let runningStopNumber = 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2">
      <div className="min-w-0 px-[18px] pt-8 pb-14 max-lg:order-2 sm:px-8 lg:pt-11 lg:pr-12 lg:pl-[max(32px,calc(100%-648px))]">
        <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 font-medium text-muted">
          <span>
            Day {day.dayNumber}, {formatLongDate(day.date)}
          </span>
          {day.stats.totalDistanceMeters > 0 && (
            <span>{formatDistance(day.stats.totalDistanceMeters, distanceUnit)} travelled</span>
          )}
          <button
            type="button"
            aria-expanded={choosingWeather}
            onClick={() => setChoosingWeather((v) => !v)}
            className={weather ? 'hover:text-act' : 'link'}
          >
            {weather ? `${weather.emoji} ${weather.label}` : 'Add weather'}
          </button>
        </p>
        {choosingWeather && (
          <div className="mt-2 flex flex-wrap gap-2">
            {WEATHER_STICKERS.map((w) => {
              const active = day.weatherSticker === w.id;
              return (
                <button
                  key={w.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    onUpdateDay({ weatherSticker: active ? undefined : w.id });
                    setChoosingWeather(false);
                  }}
                  className={`rounded border px-2.5 pt-1.5 pb-1 text-sm font-semibold hover:bg-wash ${
                    active ? 'border-ink' : 'border-line'
                  }`}
                >
                  {w.emoji} {w.label}
                </button>
              );
            })}
          </div>
        )}

        <h1 className="mt-2.5 text-[clamp(30px,3.3vw,46px)]">
          <DraftField
            key={`${day.date}|${day.title}`}
            oneParagraph
            value={day.title}
            onCommit={(title) => {
              const trimmed = title.trim();
              if (trimmed) onUpdateDay({ title: trimmed });
            }}
            ariaLabel="Day title"
          />
        </h1>

        <DraftField
          key={`${day.date}|${day.summary}`}
          value={day.summary}
          onCommit={(summary) => onUpdateDay({ summary })}
          placeholder="Write the story of your day"
          ariaLabel="Story of the day"
          className="mt-4 max-w-[62ch] text-lg leading-relaxed"
        />

        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-[15px]">
          {pendingLineCount > 0 && (
            <button
              type="button"
              disabled={lookupBusy}
              onClick={onMatchLines}
              title="Look up which real bus, train or tram line each ride in the trip was, on OpenStreetMap"
              className="link"
            >
              Find lines for {pendingLineCount} {pendingLineCount === 1 ? 'ride' : 'rides'}
            </button>
          )}
          {unnamedCount > 0 && (
            <button
              type="button"
              disabled={lookupBusy}
              onClick={onGeocodeUnnamed}
              title="Look up the names of these places on OpenStreetMap"
              className="link"
            >
              {geocodingActive
                ? 'Naming places...'
                : `Name ${unnamedCount} ${unnamedCount === 1 ? 'place' : 'places'}`}
            </button>
          )}
          <button
            type="button"
            disabled={aiBusy}
            onClick={handleAiJournal}
            title={
              hasGeminiKey
                ? 'Write the story and stop notes with Gemini'
                : 'Add a Gemini API key in Settings to use this'
            }
            className="link"
          >
            {aiBusy ? 'Writing...' : 'Write with Gemini'}
          </button>
        </div>

        <div className="mt-10">
          {day.entries.length === 0 ? (
            <p className="max-w-[50ch] text-muted">
              Your Timeline has no stops or journeys for this day.
              {day.unmatchedPhotoIds.length > 0 && ' The photos you took are below.'}
            </p>
          ) : (
            day.entries.map((entry, i) => {
              if (entry.kind === 'stop') {
                runningStopNumber++;
                const before = trackBeside(day.entries[i - 1]);
                const after = trackBeside(day.entries[i + 1]);
                return (
                  <StopCard
                    key={entry.stop.id}
                    stop={entry.stop}
                    stopNumber={runningStopNumber}
                    photos={photos}
                    photoUrls={photoUrls}
                    trackIn={before.color}
                    trackOut={after.color}
                    footIn={before.onFoot}
                    footOut={after.onFoot}
                    isSelected={selectedEntryId === entry.stop.id}
                    onSelect={toggleEntry}
                    onSelectPhoto={setLightboxPhotoId}
                    onUpdateStop={updateStop}
                  />
                );
              }

              return (
                <TransitLegCard
                  // A ride keeps its id when it is split, but its card starts afresh
                  key={`${entry.route.id}|${entry.route.change?.whole?.lineMatch?.chosenWay ?? ''}`}
                  route={entry.route}
                  distanceUnit={distanceUnit}
                  isSelected={selectedEntryId === entry.route.id}
                  onSelect={toggleEntry}
                  onUpdateRoute={updateRoute}
                  lookupBusy={lookupBusy}
                  onFindLine={findLine}
                  onFindChanges={findChanges}
                  onChooseWay={pickWay}
                  onPutBackRide={putBack}
                />
              );
            })
          )}
        </div>

        {day.unmatchedPhotoIds.length > 0 && (
          <section className="mt-6">
            <h2 className="text-[23px]">Along the way</h2>
            <p className="mt-1 text-[15px] text-muted">
              Photos that are not at a stop. Open one to add a caption or put it at a stop.
            </p>
            <div className="shots mt-4">
              {day.unmatchedPhotoIds.map((pid) => {
                const p = photos[pid];
                if (!p) return null;
                return (
                  <div key={pid} className="shot-cell">
                    <PolaroidCard photo={p} url={photoUrls[pid]} onSelect={setLightboxPhotoId} />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <nav aria-label="Other days" className="board mt-10">
          <button type="button" onClick={onPrevious} title="Or press the left arrow key">
            <span className="block text-sm font-medium text-muted">
              {previousDay ? `Day ${previousDay.dayNumber}` : 'Back to'}
            </span>
            {previousDay?.title ?? 'Cover'}
          </button>
          <button type="button" onClick={onNext} title="Or press the right arrow key">
            <span className="block text-sm font-medium text-muted">
              {nextDay ? `Day ${nextDay.dayNumber}` : 'Back to'}
            </span>
            {nextDay?.title ?? 'Cover'}
          </button>
        </nav>
      </div>

      <div className="h-[340px] lg:sticky lg:top-(--bar) lg:h-[calc(100vh-var(--bar))] lg:min-h-[420px]">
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
      </div>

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
