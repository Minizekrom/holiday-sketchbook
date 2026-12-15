import type { HolidayTrip } from '../types/sketchbook';
import {
  formatDistance,
  formatDuration,
  formatFriendlyDate,
  formatTimeRange,
  TRANSPORT_META,
} from '../utils/transportMeta';

interface PrintSketchbookViewProps {
  trip: HolidayTrip;
  photoUrls: Record<string, string>;
  distanceUnit: 'km' | 'mi';
}

/**
 * Clean printable sketchbook view shown only in @media print so "Print / Save as PDF"
 * produces a complete multi-page holiday journal across every day.
 */
export function PrintSketchbookView({
  trip,
  photoUrls,
  distanceUnit,
}: PrintSketchbookViewProps) {
  return (
    <div className="print-only p-4 text-[#1F1B18]">
      {/* Cover Page */}
      <div className="mb-8 border-b-2 border-[#2B2623]/30 pb-6">
        <p className="font-mono-ticket text-xs uppercase tracking-widest text-[#6E655D]">
          WanderSketch Travel Journal
        </p>
        <h1 className="font-display mt-2 text-4xl font-bold">{trip.title}</h1>
        {trip.subtitle && (
          <p className="font-hand mt-1 text-2xl text-[#6E655D]">{trip.subtitle}</p>
        )}
        <p className="font-mono-ticket mt-3 text-xs text-[#6E655D]">
          {formatFriendlyDate(trip.dateStart)} — {formatFriendlyDate(trip.dateEnd)} ·{' '}
          {trip.days.length} Days
        </p>
      </div>

      {/* Every Day Chapter */}
      {trip.days.map((day, idx) => {
        let stopNo = 0;
        return (
          <section
            key={day.date}
            className={idx > 0 ? 'print-page-break pt-2' : 'pt-2'}
          >
            <div className="mb-4 border-b border-[#2B2623]/20 pb-3">
              <div className="font-mono-ticket text-xs uppercase tracking-wider text-[#C85A32]">
                Day {day.dayNumber} · {formatFriendlyDate(day.date)}
              </div>
              <h2 className="font-display text-2xl font-bold">{day.title}</h2>
              {day.summary && (
                <p className="mt-2 text-sm leading-relaxed text-[#3E3732]">{day.summary}</p>
              )}
              <div className="mt-2 flex flex-wrap gap-3 text-xs text-[#6E655D]">
                <span>
                  Total: <strong>{formatDistance(day.stats.totalDistanceMeters, distanceUnit)}</strong>
                </span>
                {day.stats.modesUsed.map((m) => (
                  <span key={m}>
                    {TRANSPORT_META[m].emoji} {TRANSPORT_META[m].shortLabel}:{' '}
                    {formatDistance(day.stats.distanceByMode[m] ?? 0, distanceUnit)}
                  </span>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              {day.entries.map((entry) => {
                if (entry.kind === 'stop') {
                  stopNo++;
                  const s = entry.stop;
                  return (
                    <div
                      key={s.id}
                      className="print-avoid-break rounded-lg border border-[#2B2623]/20 p-3"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="font-display text-base font-semibold">
                          {stopNo}. {s.name}
                        </h3>
                        <span className="font-mono-ticket text-[11px] text-[#6E655D]">
                          {formatTimeRange(s.startTime, s.endTime)} ({formatDuration(s.durationMinutes)})
                        </span>
                      </div>
                      {s.address && (
                        <p className="text-[11px] text-[#6E655D]">{s.address}</p>
                      )}
                      {s.note && (
                        <p className="font-hand mt-1.5 text-lg text-[#2B2623]">{s.note}</p>
                      )}
                      {s.photoIds.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-3">
                          {s.photoIds.map((pid) => {
                            const photo = trip.photos[pid];
                            const url = photoUrls[pid];
                            if (!photo || !url) return null;
                            return (
                              <figure
                                key={pid}
                                className="w-36 border border-[#2B2623]/20 bg-white p-1.5"
                              >
                                <img
                                  src={url}
                                  alt={photo.caption || photo.fileName}
                                  className="h-24 w-full object-cover"
                                />
                                {photo.caption && (
                                  <figcaption className="font-hand mt-1 text-center text-xs">
                                    {photo.caption}
                                  </figcaption>
                                )}
                              </figure>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                }

                const r = entry.route;
                const meta = TRANSPORT_META[r.mode];
                return (
                  <div
                    key={r.id}
                    className="print-avoid-break ml-4 rounded-md border border-dashed border-[#2B2623]/25 bg-[#FAF6EE] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span>
                        <strong>
                          {meta.emoji} {meta.label}
                        </strong>
                        {r.transitLine ? ` — ${r.transitLine}` : ''}
                      </span>
                      <span className="font-mono-ticket text-[11px] text-[#6E655D]">
                        {formatDistance(r.distanceMeters, distanceUnit)} ·{' '}
                        {formatDuration(r.durationMinutes)}
                      </span>
                    </div>
                    {r.transitStops && r.transitStops.length > 0 && (
                      <p className="mt-1 text-[11px] text-[#6E655D]">
                        Stops: {r.transitStops.map((ts) => ts.name).join(' → ')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
