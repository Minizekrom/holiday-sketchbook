export interface StopPoint {
  id: string;
  /** The stop's number in the trip or day */
  number: number;
  x: number;
  y: number;
}

export interface StopGroup {
  x: number;
  y: number;
  stops: StopPoint[];
  label: string;
}

/** "3", "2-4", or "1, 3-5" for stop numbers in order. */
export function stopLabel(numbers: number[]): string {
  const runs: Array<[number, number]> = [];
  for (const n of numbers) {
    const last = runs[runs.length - 1];
    if (last && last[1] === n - 1) last[1] = n;
    else runs.push([n, n]);
  }
  const text = runs.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a}-${b}`)).join(', ');
  // A whole-trip map can have dozens in one city
  return text.length <= 9 ? text : `${numbers.length} stops`;
}

export const pinWidth = (label: string) => (label.length === 1 ? 32 : label.length * 9 + 18);

/** Puts stops whose pins would cover each other on one pin, placed at the first of them. */
export function groupStops(points: StopPoint[]): StopGroup[] {
  const groups: StopGroup[] = [];
  for (const p of points) {
    const near = groups.find(
      (g) => Math.abs(g.y - p.y) < 32 && Math.abs(g.x - p.x) < pinWidth(g.label) / 2 + 18
    );
    if (near) {
      near.stops.push(p);
      near.label = stopLabel(near.stops.map((s) => s.number));
    } else {
      groups.push({ x: p.x, y: p.y, stops: [p], label: String(p.number) });
    }
  }
  return groups;
}
