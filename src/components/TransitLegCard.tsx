import { memo, useState, type CSSProperties } from 'react';
import type { TimelineRoute, TransitLineMatch } from '../types/sketchbook';
import { applyLineCandidate, restoreOriginalLine } from '../services/transitMatcher';
import {
  formatDistance,
  formatDuration,
  formatTimeRange,
  TRANSPORT_META,
} from '../utils/transportMeta';
import { readableColor, trackColor } from '../utils/readableColor';
import { isOnFoot } from '../utils/track';

/** What a ride keeps when the user turns the lines down, so it is not looked up again by itself. */
const NOT_ON_A_LINE: TransitLineMatch = { status: 'none', candidates: [], dismissed: true };

interface TransitLegCardProps {
  route: TimelineRoute;
  distanceUnit: 'km' | 'mi';
  isSelected: boolean;
  onSelect: (routeId: string) => void;
  onUpdateRoute: (routeId: string, patch: Partial<TimelineRoute>) => void;
  /** Stop naming or line matching is running */
  lookupBusy: boolean;
  onFindLine: (routeId: string) => void;
}

export const TransitLegCard = memo(function TransitLegCard({
  route,
  distanceUnit,
  isSelected,
  onSelect,
  onUpdateRoute,
  lookupBusy,
  onFindLine,
}: TransitLegCardProps) {
  const meta = TRANSPORT_META[route.mode];
  const color = route.transitColor || meta.color;
  const [editingLine, setEditingLine] = useState(false);
  const [lineDraft, setLineDraft] = useState(route.transitLine ?? '');
  const stations = route.transitStops ?? [];
  const via = stations.slice(1, -1);
  const [viaOpen, setViaOpen] = useState(via.length <= 4);

  const match = route.lineMatch;
  const choosing = match?.status === 'choose' && match.candidates.length > 0;
  const onRealTrack = match?.status === 'matched' && Boolean(match.original);
  const canFindLine = meta.isPublicTransit && (!match || match.status === 'none');

  const chooseLine = (osmId: number) => {
    if (match) {
      const picked = { ...match, pickedByUser: true, dismissed: undefined };
      onUpdateRoute(route.id, applyLineCandidate(route, picked, osmId));
    }
  };
  const backToGpsLine = () => {
    onUpdateRoute(route.id, { ...restoreOriginalLine(route), lineMatch: NOT_ON_A_LINE });
  };

  const commitLine = () => {
    setEditingLine(false);
    const trimmed = lineDraft.trim();
    if (trimmed !== (route.transitLine ?? '')) {
      onUpdateRoute(route.id, { transitLine: trimmed || undefined });
    }
  };

  return (
    <section
      style={{ '--track': trackColor(color) } as CSSProperties}
      className={`ride pt-1 pr-1 pb-7 ${isOnFoot(route.mode) ? 'on-foot' : ''}`}
    >
      {editingLine ? (
        <input
          type="text"
          autoFocus
          aria-label="Line name"
          value={lineDraft}
          onChange={(e) => setLineDraft(e.target.value)}
          onBlur={commitLine}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitLine();
            if (e.key === 'Escape') {
              setLineDraft(route.transitLine ?? '');
              setEditingLine(false);
            }
          }}
          placeholder="For example Bus 205 or Yamanote Line"
          className="field max-w-sm"
        />
      ) : (
        <button
          type="button"
          onClick={() => onSelect(route.id)}
          aria-pressed={isSelected}
          title="Show on the map"
          style={{ color: readableColor(color) }}
          className={`text-left text-[17px] leading-tight font-bold hover:underline ${
            isSelected ? 'underline' : ''
          } decoration-2 underline-offset-4`}
        >
          {route.transitLine || meta.label}
        </button>
      )}

      <p className="flex flex-wrap items-baseline gap-x-4 text-[15px] text-muted">
        <span title={formatTimeRange(route.startTime, route.endTime)}>
          {stations.length >= 2
            ? `${stations[0].name} to ${stations[stations.length - 1].name}, `
            : route.transitLine && `${meta.label}, `}
          {formatDuration(route.durationMinutes)}, {formatDistance(route.distanceMeters, distanceUnit)}
        </span>
        {meta.isPublicTransit && !editingLine && (
          <button
            type="button"
            onClick={() => {
              setLineDraft(route.transitLine ?? '');
              setEditingLine(true);
            }}
            className="text-sm font-semibold text-muted hover:text-act"
          >
            {route.transitLine ? 'Rename' : 'Name the line'}
          </button>
        )}
        {canFindLine && (
          <button
            type="button"
            disabled={lookupBusy}
            onClick={() => onFindLine(route.id)}
            title={
              match?.status === 'none'
                ? 'No line fitted last time. Look again on OpenStreetMap'
                : 'Look up the real line on OpenStreetMap'
            }
            className="link text-sm"
          >
            Find the line
          </button>
        )}
      </p>

      {/* Real lines from OpenStreetMap: pick one, switch, or go back to the GPS line */}
      {(choosing || onRealTrack) && match && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          {choosing && <span className="w-full font-semibold">Which line was it?</span>}
          {(choosing || match.candidates.length > 1) &&
            match.candidates.map((c) => {
              const picked = match.chosenOsmId === c.osmId;
              return (
                <button
                  key={c.osmId}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => chooseLine(c.osmId)}
                  title={c.operator ? `${c.line}, ${c.operator}` : c.line}
                  className={`inline-flex items-center gap-2 rounded border px-2.5 pt-1 pb-0.5 text-left font-semibold hover:bg-wash ${
                    picked ? 'border-ink' : 'border-line text-muted'
                  }`}
                >
                  <span
                    className="inline-block h-1.5 w-4 shrink-0"
                    style={{ backgroundColor: trackColor(c.color || meta.color) }}
                  />
                  {c.line}
                </button>
              );
            })}
          {choosing ? (
            <button
              type="button"
              onClick={() => onUpdateRoute(route.id, { lineMatch: NOT_ON_A_LINE })}
              className="link"
            >
              None of these
            </button>
          ) : (
            <button
              type="button"
              onClick={backToGpsLine}
              title="Go back to the line your phone recorded"
              className="link"
            >
              Use my GPS line
            </button>
          )}
        </div>
      )}

      {/* Stations passed on the way */}
      {via.length > 0 && viaOpen && (
        <ul className="via mt-2 text-[15px] text-muted">
          {via.map((ts, idx) => (
            <li key={`${ts.name}-${idx}`}>{ts.name}</li>
          ))}
        </ul>
      )}
      {via.length > 4 && (
        <button
          type="button"
          aria-expanded={viaOpen}
          onClick={() => setViaOpen((v) => !v)}
          className="link mt-1 text-sm"
        >
          {viaOpen ? 'Hide stations' : `Show ${via.length} stations on the way`}
        </button>
      )}
    </section>
  );
});
