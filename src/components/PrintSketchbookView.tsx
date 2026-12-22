import type { CSSProperties } from 'react';
import type { HolidayTrip, TimelineStop } from '../types/sketchbook';
import {
  formatDistance,
  formatDuration,
  formatLongDate,
  formatTimeRange,
  TRANSPORT_META,
} from '../utils/transportMeta';
import { readableColor, trackColor } from '../utils/readableColor';
import { isOnFoot, trackBeside } from '../utils/track';

interface PrintSketchbookViewProps {
  trip: HolidayTrip;
  photoUrls: Record<string, string>;
  distanceUnit: 'km' | 'mi';
}

/**
 * Clean printable sketchbook view shown only in @media print so "Print / Save as PDF"
 * produces a complete multi-page holiday journal across every day.
 */
export function PrintSketchbookView({ trip, photoUrls, distanceUnit }: PrintSketchbookViewProps) {
  const photosOf = (ids: string[]) => {
    const shown = ids.filter((id) => trip.photos[id] && photoUrls[id]);
    if (shown.length === 0) return null;
    return (
      <div className="mt-3 flex flex-wrap gap-3">
        {shown.map((id) => (
          <figure key={id} className="print-avoid-break w-44 border border-line p-1.5">
            <img
              src={photoUrls[id]}
              alt={trip.photos[id].caption || trip.photos[id].fileName}
              className="aspect-[4/3] w-full object-cover"
            />
            {trip.photos[id].caption && (
              <figcaption className="font-hand mt-1 text-base leading-tight">
                {trip.photos[id].caption}
              </figcaption>
            )}
          </figure>
        ))}
      </div>
    );
  };

  const stopText = (stop: TimelineStop) => (
    <>
      <h3 className="pt-3 text-lg">{stop.name}</h3>
      <p className="text-[13px] text-muted">
        <span className="font-semibold text-ink">{formatTimeRange(stop.startTime, stop.endTime)}</span>
        {stop.address && `, ${stop.address}`}
      </p>
      {stop.note && <p className="font-hand mt-1 text-xl leading-tight">{stop.note}</p>}
      {photosOf(stop.photoIds)}
    </>
  );

  return (
    <div className="print-only">
      <div className="mb-8 border-b-[10px] border-act pb-5">
        <h1 className="text-5xl">{trip.title}</h1>
        {trip.subtitle && <p className="font-hand mt-2 text-2xl">{trip.subtitle}</p>}
        <p className="mt-3">
          {formatLongDate(trip.dateStart)} to {formatLongDate(trip.dateEnd)},{' '}
          {trip.dateEnd.slice(0, 4)}
        </p>
      </div>

      {trip.days.map((day, idx) => {
        let stopNo = 0;
        return (
          <section key={day.date} className={idx > 0 ? 'print-page-break' : ''}>
            <p className="font-medium text-muted">
              Day {day.dayNumber}, {formatLongDate(day.date)}
            </p>
            <h2 className="mt-1 text-3xl">{day.title}</h2>
            {day.summary && <p className="mt-3 text-[15px] whitespace-pre-wrap">{day.summary}</p>}
            {day.stats.modesUsed.length > 0 && (
              <p className="mt-2 text-[13px] text-muted">
                {day.stats.modesUsed
                  .map(
                    (m) =>
                      `${TRANSPORT_META[m].shortLabel} ${formatDistance(day.stats.distanceByMode[m] ?? 0, distanceUnit)}`
                  )
                  .join(', ')}
              </p>
            )}

            <div className="mt-6">
              {day.entries.map((entry, i) => {
                if (entry.kind === 'stop') {
                  stopNo++;
                  const before = trackBeside(day.entries[i - 1]);
                  const after = trackBeside(day.entries[i + 1]);
                  return (
                    <div
                      key={entry.stop.id}
                      style={
                        { '--track-in': before.color, '--track-out': after.color } as CSSProperties
                      }
                      className={`stop pb-5 ${entry.stop.photoIds.length <= 6 ? 'print-avoid-break' : ''} ${
                        before.onFoot ? 'foot-in' : ''
                      } ${after.onFoot ? 'foot-out' : ''}`}
                    >
                      <span className="station">{stopNo}</span>
                      {stopText(entry.stop)}
                    </div>
                  );
                }

                const r = entry.route;
                const meta = TRANSPORT_META[r.mode];
                const color = r.transitColor || meta.color;
                return (
                  <div
                    key={r.id}
                    style={{ '--track': trackColor(color) } as CSSProperties}
                    className={`ride print-avoid-break pb-5 text-[13px] ${isOnFoot(r.mode) ? 'on-foot' : ''}`}
                  >
                    {r.change?.at && <p className="change mb-1 font-semibold">{r.change.at}</p>}
                    <p className="text-[15px] font-bold" style={{ color: readableColor(color) }}>
                      {r.transitLine || meta.label}
                    </p>
                    <p className="text-muted">
                      {r.change && 'About '}
                      {formatDuration(r.durationMinutes)}, {formatDistance(r.distanceMeters, distanceUnit)}
                      {r.transitStops && r.transitStops.length >= 2 &&
                        `, ${r.transitStops.map((ts) => ts.name).join(', ')}`}
                    </p>
                    {r.note && <p className="font-hand text-xl leading-tight">{r.note}</p>}
                  </div>
                );
              })}
            </div>

            {day.unmatchedPhotoIds.length > 0 && (
              <>
                <h3 className="mt-4 text-lg">Along the way</h3>
                {photosOf(day.unmatchedPhotoIds)}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
