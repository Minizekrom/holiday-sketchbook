import type { LatLng, PathPoint, TimelineRoute, TransportMode } from '../types/sketchbook';
import { haversineMeters } from '../utils/geo';

/**
 * Finds the GPS points a phone got wrong. Pure and careful: a point only counts as stray when it
 * jumps away and straight back faster than anyone could have travelled.
 */

/** Fastest believable speed, in metres a second. */
const TOP_SPEED: Partial<Record<TransportMode, number>> = {
  WALKING: 5,
  CYCLING: 15,
  BUS: 35,
  TRAM: 30,
  SUBWAY: 35,
  TRAIN: 95,
  FERRY: 25,
  CAR: 55,
};
const ANY_TOP_SPEED = 95;

/** Phones wobble this much without it mattering. */
const WOBBLE_METERS = 300;
const WALK_WOBBLE_METERS = 150;

const WORST_ACCURACY_METERS = 200;
/** A phone stuck on a wrong cell tower can report a few bad points in a row. */
const MAX_STRAYS_IN_A_ROW = 3;

const WALKING_PACE = 2;
const MAX_WALK_TRIM_MS = 10 * 60_000;

export const PUBLIC_TRANSPORT = new Set<TransportMode>(['BUS', 'TRAM', 'SUBWAY', 'TRAIN', 'FERRY']);

const ms = (time: string) => new Date(time).getTime();

interface Fix extends LatLng {
  t: number;
}

function speed(a: Fix, b: Fix): number {
  // Times are often rounded to the second or minute
  return haversineMeters(a, b) / Math.max(1, Math.abs(b.t - a.t) / 1000);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Indexes of points that jump away and straight back at more than `topSpeed`. */
function findJumps(fixes: Fix[], topSpeed: number, wobble: number): number[] {
  const strays: number[] = [];
  let before = 0;
  while (before < fixes.length - 2) {
    let run = 0;
    for (let k = 1; k <= MAX_STRAYS_IN_A_ROW && before + k + 1 < fixes.length; k++) {
      const a = fixes[before];
      const first = fixes[before + 1];
      const last = fixes[before + k];
      const b = fixes[before + k + 1];
      const out = haversineMeters(a, first);
      if (out < wobble || speed(a, first) <= topSpeed) break;
      const back = haversineMeters(last, b);
      if (
        back >= wobble &&
        speed(last, b) > topSpeed &&
        haversineMeters(a, b) < Math.min(out, back) / 2
      ) {
        run = k;
        break;
      }
    }
    for (let k = 1; k <= run; k++) strays.push(before + k);
    before += run + 1;
  }
  return strays;
}

/** The points recorded during a leg, from a list in time order. */
export function pointsDuring<T extends PathPoint>(points: T[], route: TimelineRoute, leewayMs = 0): T[] {
  const start = ms(route.startTime) - leewayMs;
  const end = ms(route.endTime) + leewayMs;
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ms(points[mid].time) < start) lo = mid + 1;
    else hi = mid;
  }
  let stop = lo;
  while (stop < points.length && ms(points[stop].time) <= end) stop++;
  return points.slice(lo, stop);
}

/** The points that cannot be right. `points` must be in time order. */
export function findStrayPoints(points: PathPoint[], routes: TimelineRoute[]): Set<PathPoint> {
  const strays = new Set(
    points.filter((p) => p.accuracyMeters !== undefined && p.accuracyMeters > WORST_ACCURACY_METERS)
  );
  const toFix = (p: PathPoint): Fix => ({ lat: p.lat, lng: p.lng, t: ms(p.time) });

  const accurate = points.filter((p) => !strays.has(p));
  for (const i of findJumps(accurate.map(toFix), ANY_TOP_SPEED, WOBBLE_METERS)) strays.add(accurate[i]);

  // Knowing how someone travelled gives a much lower speed limit
  const kept = points.filter((p) => !strays.has(p));
  for (const route of routes) {
    if (route.mode === 'FLYING' || route.mode === 'OTHER') continue;
    const during = pointsDuring(kept, route);
    if (during.length === 0) continue;
    const fixes: Fix[] = [
      { ...route.startCoords, t: ms(route.startTime) },
      ...during.map(toFix),
      { ...route.endCoords, t: ms(route.endTime) },
    ];
    const usual = median(fixes.slice(1).map((f, i) => speed(fixes[i], f)));
    const top = TOP_SPEED[route.mode] ?? ANY_TOP_SPEED;
    const onFoot = route.mode === 'WALKING' || route.mode === 'CYCLING';
    // Three times this ride's usual speed is also a jump, but slow rides need room to speed up
    const limit = onFoot ? top : Math.min(top, Math.max(15, usual * 3));
    for (const i of findJumps(fixes, limit, onFoot ? WALK_WOBBLE_METERS : WOBBLE_METERS)) {
      strays.add(during[i - 1]);
    }
  }
  return strays;
}

/** Points at either end of a public transport ride that belong to the walk or wait around it. */
export function findWalkingEnds(points: PathPoint[], route: TimelineRoute): Set<PathPoint> {
  const found = new Set<PathPoint>();
  if (!PUBLIC_TRANSPORT.has(route.mode)) return found;
  const start = ms(route.startTime);
  const end = ms(route.endTime);
  const inside: PathPoint[] = [];
  for (const p of points) {
    if (ms(p.time) < start || ms(p.time) > end) found.add(p);
    else inside.push(p);
  }
  // Too few points to tell walking from riding
  if (inside.length < 4) return found;

  const slow = (a: PathPoint, b: PathPoint) =>
    speed({ ...a, t: ms(a.time) }, { ...b, t: ms(b.time) }) < WALKING_PACE;
  const longest = Math.min(MAX_WALK_TRIM_MS, (end - start) / 3);
  let from = 0;
  while (from < inside.length - 2 && ms(inside[from].time) - start < longest && slow(inside[from], inside[from + 1])) {
    found.add(inside[from++]);
  }
  let to = inside.length - 1;
  while (to > from + 1 && end - ms(inside[to].time) < longest && slow(inside[to - 1], inside[to])) {
    found.add(inside[to--]);
  }
  return found;
}
