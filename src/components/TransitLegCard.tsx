import { memo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Edit3,
  Navigation,
  TrainFront,
} from 'lucide-react';
import type { TimelineRoute } from '../types/sketchbook';
import {
  formatDistance,
  formatDuration,
  formatTimeRange,
  TRANSPORT_META,
} from '../utils/transportMeta';

interface TransitLegCardProps {
  route: TimelineRoute;
  distanceUnit: 'km' | 'mi';
  isSelected: boolean;
  onSelect: (routeId: string) => void;
  onUpdateRoute: (routeId: string, patch: Partial<TimelineRoute>) => void;
}

export const TransitLegCard = memo(function TransitLegCard({
  route,
  distanceUnit,
  isSelected,
  onSelect,
  onUpdateRoute,
}: TransitLegCardProps) {
  const meta = TRANSPORT_META[route.mode];
  const color = route.transitColor || meta.color;
  const [editingLine, setEditingLine] = useState(false);
  const [lineDraft, setLineDraft] = useState(route.transitLine ?? '');
  const [stopsExpanded, setStopsExpanded] = useState(
    Boolean(route.transitStops && route.transitStops.length > 0 && route.transitStops.length <= 5)
  );

  const commitLine = () => {
    setEditingLine(false);
    const trimmed = lineDraft.trim();
    if (trimmed !== (route.transitLine ?? '')) {
      onUpdateRoute(route.id, { transitLine: trimmed || undefined });
    }
  };

  return (
    <div
      onClick={() => onSelect(route.id)}
      className={`group relative ml-4 my-2.5 cursor-pointer rounded-xl border transition-all print-avoid-break ${
        isSelected
          ? 'border-[#C85A32] bg-[#FFFBF4] shadow-md ring-2 ring-[#C85A32]/20'
          : 'border-[#2B2623]/16 bg-[#F7F1E5]/90 hover:border-[#2B2623]/35 hover:bg-[#FAF6EE]'
      }`}
    >
      {/* Left colored ticket edge */}
      <div
        className="absolute left-0 top-2 bottom-2 w-1.5 rounded-r-full"
        style={{ backgroundColor: color }}
      />

      <div className="py-2.5 pl-4 pr-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Transport stamp & line */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="transit-stamp inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold tracking-wide"
              style={{ color, backgroundColor: meta.softBg }}
            >
              <span>{meta.emoji}</span>
              <span>{meta.label}</span>
            </span>

            {editingLine ? (
              <input
                type="text"
                autoFocus
                value={lineDraft}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setLineDraft(e.target.value)}
                onBlur={commitLine}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitLine();
                  if (e.key === 'Escape') {
                    setLineDraft(route.transitLine ?? '');
                    setEditingLine(false);
                  }
                }}
                placeholder="e.g. Bus 205, Yamanote Line"
                className="font-mono-ticket rounded border border-[#2B2623]/30 bg-[#FFFDF9] px-2 py-0.5 text-xs text-[#2B2623] focus:outline-none"
              />
            ) : route.transitLine ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLineDraft(route.transitLine ?? '');
                  setEditingLine(true);
                }}
                title="Click to edit transit line"
                className="font-mono-ticket inline-flex items-center gap-1 rounded bg-[#2B2623]/6 px-2 py-0.5 text-xs font-medium text-[#2B2623] hover:bg-[#2B2623]/12 cursor-pointer"
              >
                <TrainFront className="h-3 w-3 opacity-70" />
                <span>{route.transitLine}</span>
              </button>
            ) : meta.isPublicTransit ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLineDraft('');
                  setEditingLine(true);
                }}
                className="no-print inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[#6E655D] opacity-75 hover:bg-[#2B2623]/8 hover:opacity-100 cursor-pointer"
              >
                <Edit3 className="h-3 w-3" />
                <span>Add line / bus #</span>
              </button>
            ) : null}
          </div>

          {/* Distance, duration & clock */}
          <div className="font-mono-ticket flex items-center gap-2 text-[11px] text-[#6E655D]">
            <span className="font-semibold text-[#2B2623]">
              {formatDistance(route.distanceMeters, distanceUnit)}
            </span>
            <span>·</span>
            <span>{formatDuration(route.durationMinutes)}</span>
            <span className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">
              {formatTimeRange(route.startTime, route.endTime)}
            </span>
            <Navigation className="no-print h-3 w-3 opacity-0 transition group-hover:opacity-70" />
          </div>
        </div>

        {/* Station-by-station public transit stops */}
        {route.transitStops && route.transitStops.length > 0 && (
          <div className="mt-2 border-t border-dashed border-[#2B2623]/14 pt-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setStopsExpanded((v) => !v);
              }}
              className="flex items-center gap-1 text-[11px] font-medium text-[#6E655D] hover:text-[#2B2623] cursor-pointer"
            >
              {stopsExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
              <span>
                {route.transitStops.length} station stops ({route.transitStops[0].name} →{' '}
                {route.transitStops[route.transitStops.length - 1].name})
              </span>
            </button>

            {stopsExpanded && (
              <div className="mt-2 flex flex-wrap items-center gap-y-1.5 pl-1">
                {route.transitStops.map((ts, idx) => {
                  const isEndpoint =
                    idx === 0 || idx === route.transitStops!.length - 1;
                  return (
                    <div key={`${ts.name}-${idx}`} className="flex items-center">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full border-2"
                        style={{
                          borderColor: color,
                          backgroundColor: isEndpoint ? color : '#FAF6EE',
                        }}
                      />
                      <span
                        className={`ml-1.5 text-xs ${
                          isEndpoint
                            ? 'font-semibold text-[#2B2623]'
                            : 'text-[#6E655D]'
                        }`}
                      >
                        {ts.name}
                      </span>
                      {idx < route.transitStops!.length - 1 && (
                        <span
                          className="mx-2 inline-block h-[2px] w-4 rounded-full opacity-45"
                          style={{ backgroundColor: color }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
