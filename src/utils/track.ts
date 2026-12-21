import type { DayEntry, TransportMode } from '../types/sketchbook';
import { trackColor } from './readableColor';
import { TRANSPORT_META } from './transportMeta';

/** Walks and bike rides are drawn dashed, because they are not on a line. */
export const isOnFoot = (mode: TransportMode) => mode === 'WALKING' || mode === 'CYCLING';

export interface TrackPiece {
  color?: string;
  onFoot: boolean;
}

const NO_ROUTE = '#D3DAE3';

/** How the line looks next to a stop: the neighbouring leg's colour, or grey when none was recorded. */
export function trackBeside(neighbour: DayEntry | undefined): TrackPiece {
  if (!neighbour) return { onFoot: false };
  if (neighbour.kind === 'stop') return { color: NO_ROUTE, onFoot: false };
  const { mode, transitColor } = neighbour.route;
  return { color: trackColor(transitColor || TRANSPORT_META[mode].color), onFoot: isOnFoot(mode) };
}
