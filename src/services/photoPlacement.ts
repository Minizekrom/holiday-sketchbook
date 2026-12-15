import type { LatLng, SketchPhoto, TimelineRoute, TimelineStop } from '../types/sketchbook';
import { haversineMeters } from '../utils/geo';

const MINUTE_MS = 60_000;
const MAX_GAP_MS = 30 * MINUTE_MS;
const MAX_JUMP_METERS = 100_000;
const STOP_LEEWAY_MS = 15 * MINUTE_MS;

interface TimedPoint extends LatLng {
  t: number;
}

const ms = (time: string) => new Date(time).getTime();

/** Everything the Timeline knows about where the traveller was and when. */
export class Whereabouts {
  private readonly points: TimedPoint[];
  private readonly stops: TimelineStop[];

  constructor(
    stops: TimelineStop[],
    routes: TimelineRoute[],
    pathPoints: Array<{ lat: number; lng: number; time: string }>
  ) {
    this.stops = stops;
    this.points = [
      ...pathPoints.map((p) => ({ t: ms(p.time), lat: p.lat, lng: p.lng })),
      ...stops.flatMap((s) => [
        { t: ms(s.startTime), ...s.coords },
        { t: ms(s.endTime), ...s.coords },
      ]),
      ...routes.flatMap((r) => [
        { t: ms(r.startTime), ...r.startCoords },
        { t: ms(r.endTime), ...r.endCoords },
      ]),
    ].sort((a, b) => a.t - b.t);
  }

  /** Where the traveller was at a moment, or undefined when the Timeline has too big a gap. */
  at(time: string): LatLng | undefined {
    const t = ms(time);
    if (Number.isNaN(t)) return undefined;

    let lo = 0;
    let hi = this.points.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.points[mid].t < t) lo = mid + 1;
      else hi = mid;
    }
    const before = this.points[lo - 1];
    const after = this.points[lo];
    if (
      before &&
      after &&
      after.t - before.t <= MAX_GAP_MS &&
      haversineMeters(before, after) <= MAX_JUMP_METERS
    ) {
      const f = after.t === before.t ? 0 : (t - before.t) / (after.t - before.t);
      return {
        lat: before.lat + (after.lat - before.lat) * f,
        lng: before.lng + (after.lng - before.lng) * f,
      };
    }

    const stop = this.stops.find((s) => ms(s.startTime) <= t && t <= ms(s.endTime));
    return stop ? { ...stop.coords } : undefined;
  }

  /** Fills in a missing photo location. Real GPS is never replaced. */
  locate(photo: SketchPhoto): SketchPhoto {
    if (photo.coords || !photo.takenAt) return photo;
    const coords = this.at(photo.takenAt);
    return coords ? { ...photo, coords, coordsEstimated: true } : photo;
  }
}

/** Picks the stop a photo belongs to, by time first and then by distance. */
export function findStopForPhoto(photo: SketchPhoto, stops: TimelineStop[]): TimelineStop | null {
  let bestStop: TimelineStop | null = null;
  let bestScore = Infinity;
  const photoTime = photo.takenAt ? ms(photo.takenAt) : NaN;

  for (const stop of stops) {
    const timeMatch =
      photoTime >= ms(stop.startTime) - STOP_LEEWAY_MS &&
      photoTime <= ms(stop.endTime) + STOP_LEEWAY_MS;
    const distance = photo.coords ? haversineMeters(photo.coords, stop.coords) : null;

    let score = Infinity;
    if (timeMatch && (distance === null || distance <= 1500)) {
      score = distance ?? 100;
    } else if (distance !== null && distance <= 250 && !photo.coordsEstimated) {
      score = 500 + distance;
    }
    if (score < bestScore) {
      bestScore = score;
      bestStop = stop;
    }
  }
  return bestStop;
}
