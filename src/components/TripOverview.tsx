import { useMemo, useState, type ReactNode } from 'react';
import type {
  CleanupSummary,
  DayEntry,
  HolidayTrip,
  SketchbookDay,
  TransportMode,
} from '../types/sketchbook';
import {
  formatDistance,
  formatLongDate,
  formatShortDate,
  TRANSPORT_META,
} from '../utils/transportMeta';
import { DraftField } from './DraftField';
import { SketchMap } from './SketchMap';

interface TripOverviewProps {
  trip: HolidayTrip;
  photoUrls: Record<string, string>;
  distanceUnit: 'km' | 'mi';
  onSelectDay: (dayIndex: number) => void;
  onUpdateTripMeta: (patch: { title?: string; subtitle?: string }) => void;
  /** Whether the trip is saved online, and the button to do so */
  onlineStatus: ReactNode;
  /** Stop naming or line matching is running; both rewrite the trip */
  lookupBusy: boolean;
  onCleanGps: () => void;
  onUndoCleanup: () => void;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function describeCleanup({ strayPoints, tidiedRides, joinedLegs }: CleanupSummary): string {
  const parts = [
    strayPoints > 0 && `removed ${count(strayPoints, 'stray GPS point', 'stray GPS points')}`,
    tidiedRides > 0 && `tidied ${count(tidiedRides, 'route', 'routes')}`,
    joinedLegs > 0 && `joined ${count(joinedLegs, 'split journey', 'split journeys')}`,
  ].filter(Boolean);
  if (parts.length === 0) return 'Checked, and nothing needed fixing.';
  const text = parts.join(', ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/** The first photo of a day that has a preview. */
function dayCover(day: SketchbookDay, photoUrls: Record<string, string>): string | undefined {
  const ids = day.entries.flatMap((e) => (e.kind === 'stop' ? e.stop.photoIds : []));
  return [...ids, ...day.unmatchedPhotoIds].find((id) => photoUrls[id]);
}

export function TripOverview({
  trip,
  photoUrls,
  distanceUnit,
  onSelectDay,
  onUpdateTripMeta,
  onlineStatus,
  lookupBusy,
  onCleanGps,
  onUndoCleanup,
}: TripOverviewProps) {
  const cleanup = trip.cleanup;
  const cleanupChanged =
    cleanup && cleanup.strayPoints + cleanup.tidiedRides + cleanup.joinedLegs > 0;
  const [filterDayIdx, setFilterDayIdx] = useState<number | 'all'>('all');

  const [trackedId, setTrackedId] = useState(trip.id);
  if (trip.id !== trackedId) {
    setTrackedId(trip.id);
    setFilterDayIdx('all');
  }

  const totals = useMemo(() => {
    let totalDistance = 0;
    let totalStops = 0;
    let totalPhotos = 0;
    let transitLegs = 0;
    const distanceByMode: Partial<Record<TransportMode, number>> = {};

    for (const day of trip.days) {
      totalDistance += day.stats.totalDistanceMeters;
      totalStops += day.stats.stopCount;
      totalPhotos += day.stats.photoCount;
      for (const e of day.entries) {
        if (e.kind === 'route' && TRANSPORT_META[e.route.mode].isPublicTransit) {
          transitLegs++;
        }
      }
      for (const [mode, dist] of Object.entries(day.stats.distanceByMode)) {
        const m = mode as TransportMode;
        distanceByMode[m] = (distanceByMode[m] ?? 0) + (dist ?? 0);
      }
    }

    const sortedModes = (Object.entries(distanceByMode) as Array<[TransportMode, number]>)
      .filter(([, d]) => d > 0)
      .sort((a, b) => b[1] - a[1]);

    return {
      totalDistance,
      totalStops,
      totalPhotos,
      transitLegs,
      sortedModes,
    };
  }, [trip.days]);

  const mapEntries = useMemo<DayEntry[]>(() => {
    if (filterDayIdx === 'all') {
      return trip.days.flatMap((d) => d.entries);
    }
    return trip.days[filterDayIdx]?.entries ?? [];
  }, [trip.days, filterDayIdx]);

  const mapUnmatchedPhotos = useMemo(() => {
    if (filterDayIdx === 'all') {
      return trip.days.flatMap((d) => d.unmatchedPhotoIds);
    }
    return trip.days[filterDayIdx]?.unmatchedPhotoIds ?? [];
  }, [trip.days, filterDayIdx]);

  const dates =
    trip.dateStart === trip.dateEnd
      ? formatLongDate(trip.dateStart)
      : `${formatLongDate(trip.dateStart)} to ${formatLongDate(trip.dateEnd)}`;
  const facts = [
    count(trip.days.length, 'day', 'days'),
    totals.totalDistance > 0 && formatDistance(totals.totalDistance, distanceUnit),
    totals.totalStops > 0 && count(totals.totalStops, 'place', 'places'),
    totals.transitLegs > 0 && count(totals.transitLegs, 'ride', 'rides'),
    totals.totalPhotos > 0 && count(totals.totalPhotos, 'photo', 'photos'),
  ].filter(Boolean);

  return (
    <div>
      <section className="grid grid-cols-1 lg:min-h-[520px] lg:grid-cols-12">
        <div className="flex min-w-0 flex-col justify-center px-[18px] py-10 sm:px-8 lg:col-span-5 lg:py-14 lg:pr-10 lg:pl-[max(32px,calc(120%-648px))]">
          <h1 className="text-[clamp(42px,5.6vw,84px)] leading-none">
            <DraftField
              key={`${trip.id}|${trip.title}`}
              oneParagraph
              value={trip.title}
              onCommit={(title) => {
                const t = title.trim();
                if (t) onUpdateTripMeta({ title: t });
              }}
              ariaLabel="Holiday title"
            />
          </h1>
          <DraftField
            key={`${trip.id}|${trip.subtitle ?? ''}`}
            oneParagraph
            value={trip.subtitle ?? ''}
            onCommit={(subtitle) => onUpdateTripMeta({ subtitle: subtitle.trim() })}
            placeholder="Add a subtitle, or who came along"
            ariaLabel="Subtitle"
            className="font-hand mt-4 text-[28px] leading-tight font-medium"
          />
          <p className="mt-6 text-lg">
            {dates}, {trip.dateEnd.slice(0, 4)}
          </p>
          <p className="mt-1 text-lg text-muted">{facts.join(', ')}</p>
          <p className="mt-6 text-[15px] text-muted">{onlineStatus}</p>
        </div>

        <div className="h-[360px] lg:col-span-7 lg:h-auto">
          <SketchMap
            entries={mapEntries}
            photos={trip.photos}
            photoUrls={photoUrls}
            unmatchedPhotoIds={mapUnmatchedPhotos}
            distanceUnit={distanceUnit}
            controls={
              trip.days.length > 1 && (
                <select
                  aria-label="Days shown on the map"
                  value={String(filterDayIdx)}
                  onChange={(e) =>
                    setFilterDayIdx(e.target.value === 'all' ? 'all' : Number(e.target.value))
                  }
                  className="btn pr-2 pl-3 text-sm"
                >
                  <option value="all">Whole trip</option>
                  {trip.days.map((d, idx) => (
                    <option key={d.date} value={idx}>
                      Day {d.dayNumber}
                    </option>
                  ))}
                </select>
              )
            }
          />
        </div>
      </section>

      <div className="page">
        {totals.sortedModes.length > 0 && (
          <section className="pt-9" aria-label="How you travelled">
            <div className="flex h-[22px] gap-[3px]">
              {totals.sortedModes.map(([mode, dist]) => (
                <div
                  key={mode}
                  title={`${TRANSPORT_META[mode].label}, ${formatDistance(dist, distanceUnit)}`}
                  className="min-w-1.5 basis-0"
                  style={{ flexGrow: dist, backgroundColor: TRANSPORT_META[mode].color }}
                />
              ))}
            </div>
            <p className="mt-4 text-[15px] text-muted">
              {cleanup
                ? describeCleanup(cleanup)
                : 'Clean up the GPS to remove points where the phone got lost and join journeys it split in two.'}{' '}
              {(!cleanup || cleanupChanged) && (
                <button
                  type="button"
                  disabled={lookupBusy}
                  onClick={cleanup ? onUndoCleanup : onCleanGps}
                  className="link"
                >
                  {cleanup ? 'Undo cleanup' : 'Clean up GPS'}
                </button>
              )}
            </p>
          </section>
        )}

        <section className="pt-12 pb-20" aria-label="Days">
          <div className="chapters">
            {trip.days.map((day, idx) => {
              const coverId = dayCover(day, photoUrls);
              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => onSelectDay(idx)}
                  className="chapter"
                >
                  <span className="station">{day.dayNumber}</span>
                  <span className="when block pt-2.5 pb-2.5 text-[15px] font-medium text-muted">
                    {formatShortDate(day.date)}
                    {day.stats.totalDistanceMeters > 0 &&
                      `, ${formatDistance(day.stats.totalDistanceMeters, distanceUnit)}`}
                  </span>
                  {coverId && (
                    <img
                      src={photoUrls[coverId]}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="aspect-[3/2] w-full bg-wash object-cover"
                    />
                  )}
                  <h3 className={`text-[23px] ${coverId ? 'mt-4' : ''}`}>{day.title}</h3>
                  <p className="mt-2 line-clamp-3 text-muted">{day.summary}</p>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
