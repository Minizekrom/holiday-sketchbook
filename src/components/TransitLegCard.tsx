import { memo, useState, type CSSProperties } from 'react';
import type { TimelineRoute, TransitLineMatch, TransitWay } from '../types/sketchbook';
import { canHaveChanges, mainLine } from '../services/changeOfLine';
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

/** Lets the user say which way a ride with a change of line went. */
function WayChoice({
  ways,
  chosen,
  fallbackColor,
  onChoose,
}: {
  ways: TransitWay[];
  chosen?: string;
  fallbackColor: string;
  onChoose: (wayId: string) => void;
}) {
  return (
    <ul className="space-y-2">
      {ways.map((way) => (
        <li key={way.id}>
          <button
            type="button"
            aria-pressed={way.id === chosen}
            onClick={() => onChoose(way.id)}
            className={`w-full max-w-sm rounded border px-3 pt-2 pb-1.5 text-left hover:bg-wash ${
              way.id === chosen ? 'border-ink' : 'border-line'
            }`}
          >
            {way.parts.map((part) => {
              const line = mainLine(part);
              return (
                <span key={part.id} className="block">
                  {part.change?.at && <span className="block pl-6 text-muted">{part.change.at}</span>}
                  <span className="flex items-center gap-2 font-semibold">
                    <span
                      className="inline-block h-1.5 w-4 shrink-0"
                      style={{ backgroundColor: trackColor(line.color || fallbackColor) }}
                    />
                    {line.line}
                  </span>
                </span>
              );
            })}
          </button>
        </li>
      ))}
    </ul>
  );
}

interface TransitLegCardProps {
  route: TimelineRoute;
  distanceUnit: 'km' | 'mi';
  isSelected: boolean;
  onSelect: (routeId: string) => void;
  onUpdateRoute: (routeId: string, patch: Partial<TimelineRoute>) => void;
  /** Stop naming or line matching is running */
  lookupBusy: boolean;
  onFindLine: (routeId: string) => void;
  onFindChanges: (routeId: string) => void;
  onChooseWay: (rideId: string, wayId: string) => void;
  onPutBackRide: (rideId: string) => void;
}

export const TransitLegCard = memo(function TransitLegCard({
  route,
  distanceUnit,
  isSelected,
  onSelect,
  onUpdateRoute,
  lookupBusy,
  onFindLine,
  onFindChanges,
  onChooseWay,
  onPutBackRide,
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

  // A ride with a change of line is several cards; its first one speaks for the whole ride
  const { change } = route;
  const isFirstPart = change?.part === 0;
  const waysToAsk = change || match?.pickedByUser ? undefined : match?.ways;
  // One line fits as well, so changing is only a suggestion
  const fitsOneLine = Boolean(match && match.candidates.length > 0);
  const otherWays = change?.whole?.lineMatch;
  const [waysOpen, setWaysOpen] = useState(false);

  const backToGpsLine = () => {
    if (change) onPutBackRide(change.rideId);
    else onUpdateRoute(route.id, { ...restoreOriginalLine(route), lineMatch: NOT_ON_A_LINE });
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
      {change?.at && <p className="change mb-3 font-semibold">{change.at}</p>}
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
          {/* When a change was made is worked out, not recorded */}
          {change && 'about '}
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
      {(choosing || (onRealTrack && (!change || isFirstPart || match.candidates.length > 1))) && match && (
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
              onClick={backToGpsLine}
              className="link"
            >
              None of these
            </button>
          ) : (!change || isFirstPart) && (
            <button
              type="button"
              onClick={backToGpsLine}
              title="Go back to the line your phone recorded"
              className="link"
            >
              Use my GPS line
            </button>
          )}
          {!waysToAsk && canHaveChanges(route) && (
            <button
              type="button"
              disabled={lookupBusy}
              onClick={() => onFindChanges(route.id)}
              title="Look for the lines you used on OpenStreetMap"
              className="link"
            >
              I changed lines
            </button>
          )}
          {isFirstPart && otherWays?.ways && otherWays.ways.length > 1 && (
            <button
              type="button"
              aria-expanded={waysOpen}
              onClick={() => setWaysOpen((v) => !v)}
              className="link"
            >
              {waysOpen ? 'Hide other ways' : 'Went another way?'}
            </button>
          )}
        </div>
      )}

      {/* No single line explains the ride: say which lines it was, with the change between them */}
      {waysToAsk && (
        <div className="mt-2 text-sm">
          <p className="mb-2 font-semibold">
            {choosing
              ? 'Or did you change lines?'
              : fitsOneLine
                ? 'Did you change lines?'
                : 'Which way did you go?'}
          </p>
          <WayChoice
            ways={waysToAsk}
            fallbackColor={meta.color}
            onChoose={(wayId) => onChooseWay(route.id, wayId)}
          />
          {!choosing && (
            <button
              type="button"
              onClick={
                fitsOneLine
                  ? () =>
                      onUpdateRoute(route.id, {
                        lineMatch: { ...match!, ways: undefined, pickedByUser: true },
                      })
                  : backToGpsLine
              }
              className="link mt-2"
            >
              {fitsOneLine ? 'No, it was one line' : 'None of these'}
            </button>
          )}
        </div>
      )}
      {waysOpen && change && otherWays?.ways && (
        <div className="mt-2 text-sm">
          <WayChoice
            ways={otherWays.ways}
            chosen={otherWays.chosenWay}
            fallbackColor={meta.color}
            onChoose={(wayId) => onChooseWay(change.rideId, wayId)}
          />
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
