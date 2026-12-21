import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Camera,
  Compass,
  MapPin,
  Route,
  TrainFront,
  Undo2,
} from 'lucide-react';
import type {
  CleanupSummary,
  DayEntry,
  HolidayTrip,
  TransportMode,
} from '../types/sketchbook';
import {
  formatDistance,
  formatFriendlyDate,
  formatShortDate,
  TRANSPORT_META,
} from '../utils/transportMeta';
import { SketchMap } from './SketchMap';

interface TripOverviewProps {
  trip: HolidayTrip;
  photoUrls: Record<string, string>;
  distanceUnit: 'km' | 'mi';
  onSelectDay: (dayIndex: number) => void;
  onUpdateTripMeta: (patch: { title?: string; subtitle?: string }) => void;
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

export function TripOverview({
  trip,
  photoUrls,
  distanceUnit,
  onSelectDay,
  onUpdateTripMeta,
  lookupBusy,
  onCleanGps,
  onUndoCleanup,
}: TripOverviewProps) {
  const cleanup = trip.cleanup;
  const cleanupChanged =
    cleanup && cleanup.strayPoints + cleanup.tidiedRides + cleanup.joinedLegs > 0;
  const [filterDayIdx, setFilterDayIdx] = useState<number | 'all'>('all');
  const [titleDraft, setTitleDraft] = useState(trip.title);
  const [subtitleDraft, setSubtitleDraft] = useState(trip.subtitle ?? '');

  const [trackedId, setTrackedId] = useState(trip.id);
  if (trip.id !== trackedId) {
    setTrackedId(trip.id);
    setTitleDraft(trip.title);
    setSubtitleDraft(trip.subtitle ?? '');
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

  return (
    <div className="paper-surface mx-auto max-w-7xl rounded-2xl border border-[#2B2623]/20 shadow-xl">
      {/* Sketchbook Cover Header */}
      <section className="rounded-t-2xl border-b border-[#2B2623]/15 bg-[#F4EBDC] px-6 py-7 sm:px-10">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-[#2B2623]/20 bg-[#FAF6EE] px-3 py-1 text-xs font-medium text-[#6E655D]">
              <Calendar className="h-3.5 w-3.5 text-[#C85A32]" />
              <span>
                {formatFriendlyDate(trip.dateStart)} — {formatFriendlyDate(trip.dateEnd)}
              </span>
              {trip.isDemo && (
                <span className="ml-1 rounded bg-[#C85A32]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#C85A32]">
                  Sample Trip
                </span>
              )}
            </div>

            <input
              type="text"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                const t = titleDraft.trim();
                if (t && t !== trip.title) onUpdateTripMeta({ title: t });
              }}
              className="font-display block w-full bg-transparent text-3xl font-bold text-[#2B2623] focus:border-b focus:border-[#C85A32] focus:outline-none sm:text-5xl"
            />
            <input
              type="text"
              value={subtitleDraft}
              onChange={(e) => setSubtitleDraft(e.target.value)}
              onBlur={() => {
                if (subtitleDraft !== (trip.subtitle ?? '')) {
                  onUpdateTripMeta({ subtitle: subtitleDraft });
                }
              }}
              placeholder="Add a holiday subtitle or travel companions..."
              className="font-hand mt-1 block w-full bg-transparent text-2xl text-[#6E655D] focus:border-b focus:border-[#C85A32]/50 focus:outline-none"
            />
          </div>

          {/* Key Trip Stamps */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="ink-box px-3.5 py-2.5 text-center">
              <div className="font-mono-ticket text-[10px] uppercase text-[#6E655D]">
                Distance
              </div>
              <div className="font-display text-lg font-bold text-[#2B2623]">
                {formatDistance(totals.totalDistance, distanceUnit)}
              </div>
            </div>
            <div className="ink-box px-3.5 py-2.5 text-center">
              <div className="font-mono-ticket text-[10px] uppercase text-[#6E655D]">
                Places
              </div>
              <div className="font-display text-lg font-bold text-[#2B2623]">
                {totals.totalStops}
              </div>
            </div>
            <div className="ink-box px-3.5 py-2.5 text-center">
              <div className="font-mono-ticket text-[10px] uppercase text-[#6E655D]">
                Transit Rides
              </div>
              <div className="font-display text-lg font-bold text-[#2D6A4F]">
                {totals.transitLegs}
              </div>
            </div>
            <div className="ink-box px-3.5 py-2.5 text-center">
              <div className="font-mono-ticket text-[10px] uppercase text-[#6E655D]">
                Snapshots
              </div>
              <div className="font-display text-lg font-bold text-[#C85A32]">
                {totals.totalPhotos}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Full-Trip Atlas + Transport Ledger */}
      <section className="grid grid-cols-1 gap-6 p-6 sm:p-8 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display flex items-center gap-2 text-xl font-semibold text-[#2B2623]">
              <Compass className="h-5 w-5 text-[#C85A32]" />
              Complete Holiday Atlas
            </h2>
            <div className="no-print flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterDayIdx('all')}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                  filterDayIdx === 'all'
                    ? 'bg-[#2B2623] text-[#FAF6EE]'
                    : 'border border-[#2B2623]/20 bg-[#FAF6EE] text-[#2B2623] hover:bg-[#EFE7D8]'
                }`}
              >
                All {trip.days.length} Days
              </button>
              {trip.days.map((d, idx) => (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => setFilterDayIdx(idx)}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    filterDayIdx === idx
                      ? 'bg-[#C85A32] text-[#FAF6EE]'
                      : 'border border-[#2B2623]/20 bg-[#FAF6EE] text-[#2B2623] hover:bg-[#EFE7D8]'
                  }`}
                >
                  Day {d.dayNumber}
                </button>
              ))}
            </div>
          </div>

          <SketchMap
            entries={mapEntries}
            photos={trip.photos}
            photoUrls={photoUrls}
            unmatchedPhotoIds={mapUnmatchedPhotos}
            distanceUnit={distanceUnit}
            heightClass="h-[340px] sm:h-[420px]"
          />
        </div>

        {/* Transport Ledger */}
        <div className="space-y-4 lg:col-span-4">
          <h2 className="font-display flex items-center gap-2 text-xl font-semibold text-[#2B2623]">
            <TrainFront className="h-5 w-5 text-[#2D6A4F]" />
            Transport Ledger
          </h2>
          <div className="ink-box space-y-3.5 p-4">
            {totals.sortedModes.length === 0 ? (
              <p className="text-sm text-[#6E655D]">
                No route distances recorded yet.
              </p>
            ) : (
              totals.sortedModes.map(([mode, dist]) => {
                const meta = TRANSPORT_META[mode];
                const pct =
                  totals.totalDistance > 0
                    ? Math.max(4, Math.round((dist / totals.totalDistance) * 100))
                    : 0;
                return (
                  <div key={mode} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-semibold text-[#2B2623]">
                        <span>{meta.emoji}</span>
                        <span>{meta.label}</span>
                      </span>
                      <span className="font-mono-ticket text-[#6E655D]">
                        {formatDistance(dist, distanceUnit)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EFE7D8]">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: meta.color }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {totals.sortedModes.length > 0 && (
            <div className="no-print ink-box p-4 text-xs leading-relaxed text-[#5C534B]">
              <p className="font-display mb-1 text-sm font-semibold text-[#2B2623]">GPS cleanup</p>
              <p>
                {cleanup
                  ? describeCleanup(cleanup)
                  : 'Remove points where the phone got lost, and join journeys it split in two.'}
              </p>
              {(!cleanup || cleanupChanged) && (
                <button
                  type="button"
                  disabled={lookupBusy}
                  onClick={cleanup ? onUndoCleanup : onCleanGps}
                  className="mt-2 flex items-center gap-1.5 rounded-lg border border-[#2B2623]/20 bg-[#FAF6EE] px-3 py-1.5 text-xs font-medium text-[#2B2623] hover:bg-[#EFE7D8] disabled:opacity-50 cursor-pointer"
                >
                  {cleanup ? (
                    <Undo2 className="h-3.5 w-3.5 text-[#C85A32]" />
                  ) : (
                    <Route className="h-3.5 w-3.5 text-[#2D6A4F]" />
                  )}
                  <span>{cleanup ? 'Undo cleanup' : 'Clean up GPS'}</span>
                </button>
              )}
            </div>
          )}

          <div className="ink-box bg-[#F7EFE1] p-4 text-xs leading-relaxed text-[#5C534B]">
            <p className="font-display mb-1 text-sm font-semibold text-[#2B2623]">
              Sketchbook Tip
            </p>
            Flip into any day below to trace your exact routes, inspect public transport
            lines &amp; station stops, edit place names, or add handwritten memories next
            to your Polaroids.
          </div>
        </div>
      </section>

      {/* Day-by-Day Postcard Chapters */}
      <section className="border-t border-[#2B2623]/12 px-6 py-7 sm:px-8">
        <h2 className="font-display mb-5 text-2xl font-semibold text-[#2B2623]">
          Daily Chapters
        </h2>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {trip.days.map((day, idx) => {
            // Find a cover photo for this day
            let coverId: string | undefined;
            for (const e of day.entries) {
              if (e.kind === 'stop' && e.stop.photoIds.length > 0) {
                coverId = e.stop.photoIds[0];
                break;
              }
            }
            if (!coverId && day.unmatchedPhotoIds.length > 0) {
              coverId = day.unmatchedPhotoIds[0];
            }
            const coverUrl = coverId ? photoUrls[coverId] : undefined;

            return (
              <button
                key={day.date}
                type="button"
                onClick={() => onSelectDay(idx)}
                className="ink-box group flex flex-col overflow-hidden text-left transition hover:-translate-y-1 hover:border-[#C85A32]/60 cursor-pointer"
              >
                <div className="relative h-40 w-full overflow-hidden bg-[#EFE7D8]">
                  {coverUrl ? (
                    <img
                      src={coverUrl}
                      alt={day.title}
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center text-[#6E655D]/60">
                      <MapPin className="h-8 w-8 mb-1" />
                      <span className="font-hand text-lg">Day {day.dayNumber} Map Log</span>
                    </div>
                  )}
                  <span className="font-mono-ticket absolute top-3 left-3 rounded-md bg-[#2B2623]/85 px-2.5 py-0.5 text-xs font-semibold text-[#FAF6EE]">
                    Day {day.dayNumber} · {formatShortDate(day.date)}
                  </span>
                </div>

                <div className="flex flex-1 flex-col p-4">
                  <h3 className="font-display text-lg font-semibold text-[#2B2623] group-hover:text-[#C85A32]">
                    {day.title}
                  </h3>
                  <p className="mt-1.5 line-clamp-2 flex-1 text-xs leading-relaxed text-[#6E655D]">
                    {day.summary}
                  </p>

                  <div className="mt-3 flex items-center justify-between border-t border-dashed border-[#2B2623]/15 pt-3 text-xs text-[#6E655D]">
                    <div className="flex items-center gap-1.5">
                      {day.stats.modesUsed.slice(0, 4).map((m) => (
                        <span key={m} title={TRANSPORT_META[m].label}>
                          {TRANSPORT_META[m].emoji}
                        </span>
                      ))}
                      <span className="font-mono-ticket ml-1">
                        {formatDistance(day.stats.totalDistanceMeters, distanceUnit)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {day.stats.photoCount > 0 && (
                        <span className="flex items-center gap-0.5">
                          <Camera className="h-3.5 w-3.5" />
                          {day.stats.photoCount}
                        </span>
                      )}
                      <ArrowRight className="h-4 w-4 text-[#C85A32] transition group-hover:translate-x-1" />
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
