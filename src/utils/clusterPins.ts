export interface PinPoint {
  id: string;
  /** Position in map pixels at the current zoom */
  x: number;
  y: number;
}

export interface PinCluster extends Omit<PinPoint, 'id'> {
  ids: string[];
}

const CELL_PX = 64;

/** Groups pins that would overlap on screen, so a big album needs only a few map markers. */
export function clusterPins(points: PinPoint[]): PinCluster[] {
  const cells = new Map<string, PinCluster>();
  for (const p of points) {
    const key = `${Math.floor(p.x / CELL_PX)}|${Math.floor(p.y / CELL_PX)}`;
    const cell = cells.get(key);
    if (cell) cell.ids.push(p.id);
    else cells.set(key, { x: p.x, y: p.y, ids: [p.id] });
  }
  return [...cells.values()];
}
