import type {
  DayEntry,
  HolidayTrip,
  LatLng,
  PathPoint,
  TimelineRoute,
  TransitLineMatch,
} from '../types/sketchbook';
import { haversineMeters } from '../utils/geo';
import { findStrayPoints, findWalkingEnds, pointsDuring, PUBLIC_TRANSPORT } from './timelineCleaner';
import { recordLineMatch } from './transitMatcher';
import {
  downsamplePath,
  polylineLengthMeters,
  recordedRides,
  withEntries,
} from './tripAssembler';

/** GPS cleanup for a whole trip. Everything it changes is kept in the trip, so it can be undone. */

const MAX_JOIN_GAP_MS = 5 * 60_000;
const MAX_JOIN_GAP_METERS = 200;
/** Trains pick the signal up again further along */
const MAX_RIDE_GAP_METERS = 500;
/** The assembler gives rides the points from 2 minutes either side */
const STITCH_LEEWAY_MS = 2 * 60_000;

const JOINABLE = new Set(['WALKING', 'CYCLING', 'CAR']);

const ms = (time: string) => new Date(time).getTime();
const place = (p: LatLng) => `${p.lat},${p.lng}`;

/** The leg's own GPS line, even while it is drawn on a real line's track. */
const gpsPath = (route: TimelineRoute) => route.lineMatch?.original?.path ?? route.path;

function withGpsPath(route: TimelineRoute, path: LatLng[]): TimelineRoute {
  const match = route.lineMatch;
  return match?.original
    ? { ...route, lineMatch: { ...match, original: { ...match.original, path } } }
    : { ...route, path };
}

function cleanRoute(route: TimelineRoute, points: PathPoint[], strays: Set<PathPoint>): TimelineRoute {
  const path = gpsPath(route);
  if (route.mode === 'FLYING' || path.length <= 2) return route;
  const nearby = pointsDuring(points, route, STITCH_LEEWAY_MS);
  const kept = nearby.filter((p) => !strays.has(p));
  const walking = findWalkingEnds(kept, route);
  const good = new Set(kept.filter((p) => !walking.has(p)).map(place));
  const bad = new Set(
    nearby.filter((p) => strays.has(p) || walking.has(p)).map(place).filter((key) => !good.has(key))
  );
  const cleaned = path.filter((p, i) => i === 0 || i === path.length - 1 || !bad.has(place(p)));
  if (cleaned.length === path.length) return route;
  // Google's own distance is kept; one measured along the GPS line has to be measured again
  const measured = Math.abs(polylineLengthMeters(path) - route.distanceMeters) <= 1;
  return {
    ...withGpsPath(route, cleaned),
    distanceMeters: measured ? polylineLengthMeters(cleaned) : route.distanceMeters,
    beforeCleanup: { path, distanceMeters: route.distanceMeters },
  };
}

function follows(a: TimelineRoute, b: TimelineRoute, maxGapMeters: number): boolean {
  const gap = ms(b.startTime) - ms(a.endTime);
  return (
    a.mode === b.mode &&
    gap >= -60_000 &&
    gap <= MAX_JOIN_GAP_MS &&
    haversineMeters(a.endCoords, b.startCoords) <= maxGapMeters
  );
}

/** The line name the Timeline gave, not one filled in by a match. */
const givenLine = (route: TimelineRoute) => (route.lineMatch?.original ?? route).transitLine;

/** Two legs as one, remembering both. */
export function joinLegs(a: TimelineRoute, b: TimelineRoute): TimelineRoute {
  const notes = [a.note, b.note].filter(Boolean).join('\n');
  return {
    id: a.id,
    mode: a.mode,
    rawActivityType: a.rawActivityType,
    startTime: a.startTime,
    endTime: b.endTime,
    startUtc: a.startUtc,
    durationMinutes: Math.max(
      a.durationMinutes + b.durationMinutes,
      Math.round((ms(b.endTime) - ms(a.startTime)) / 60_000)
    ),
    distanceMeters: a.distanceMeters + b.distanceMeters,
    startCoords: a.startCoords,
    endCoords: b.endCoords,
    path: downsamplePath([...gpsPath(a), ...gpsPath(b)], 250),
    transitLine: givenLine(a) === givenLine(b) ? givenLine(a) : undefined,
    fromPlaceName: a.fromPlaceName,
    toPlaceName: b.toPlaceName,
    note: notes || undefined,
    joinedFrom: [...(a.joinedFrom ?? [a]), ...(b.joinedFrom ?? [b])],
  };
}

function joinNeighbours(entries: DayEntry[]): { entries: DayEntry[]; joined: number } {
  const result: DayEntry[] = [];
  let joined = 0;
  for (const entry of entries) {
    const prev = result[result.length - 1];
    if (
      entry.kind === 'route' &&
      prev?.kind === 'route' &&
      JOINABLE.has(entry.route.mode) &&
      follows(prev.route, entry.route, MAX_JOIN_GAP_METERS)
    ) {
      result[result.length - 1] = { kind: 'route', route: joinLegs(prev.route, entry.route) };
      joined++;
    } else {
      result.push(entry);
    }
  }
  return { entries: result, joined };
}

/** Forgets a lookup that found no clear line, so better data gets another try. */
function lookAgain(route: TimelineRoute): TimelineRoute {
  const match = route.lineMatch;
  return match && match.status !== 'matched' && !match.dismissed ? { ...route, lineMatch: undefined } : route;
}

export function cleanTrip(trip: HolidayTrip): HolidayTrip {
  if (trip.cleanup) return trip;
  const points = trip.days
    .flatMap((d) => d.rawPathPoints)
    .map((p) => ({ p, t: ms(p.time) }))
    .sort((a, b) => a.t - b.t)
    .map(({ p }) => p);
  const routes = trip.days.flatMap((d) => recordedRides(d.entries));
  const strays = findStrayPoints(points, routes);

  const cleanup = { strayPoints: strays.size, tidiedRides: 0, joinedLegs: 0 };
  const days = trip.days.map((day) => {
    const tidied = day.entries.map((e): DayEntry => {
      if (e.kind !== 'route') return e;
      if (e.route.change) {
        // Its parts are drawn on real lines; the GPS is in the ride they were split from
        const { whole } = e.route.change;
        const cleaned = whole && cleanRoute(whole, points, strays);
        if (cleaned === whole) return e;
        cleanup.tidiedRides++;
        return { kind: 'route', route: { ...e.route, change: { ...e.route.change, whole: cleaned } } };
      }
      const route = cleanRoute(e.route, points, strays);
      if (route !== e.route) cleanup.tidiedRides++;
      return { kind: 'route', route: lookAgain(route) };
    });
    const { entries, joined } = joinNeighbours(tidied);
    cleanup.joinedLegs += joined;
    const strayPoints = day.rawPathPoints.filter((p) => strays.has(p));
    return {
      ...withEntries(day, entries),
      ...(strayPoints.length > 0 && {
        rawPathPoints: day.rawPathPoints.filter((p) => !strays.has(p)),
        strayPoints,
      }),
    };
  });
  return { ...trip, days, cleanup };
}

function undoRoute(route: TimelineRoute): TimelineRoute[] {
  const whole = route.change?.whole;
  if (whole) {
    const [before] = undoRoute(whole);
    return [{ ...route, change: { ...route.change!, whole: before } }];
  }
  if (route.joinedFrom) {
    const parts = route.joinedFrom.flatMap(undoRoute);
    const partNotes = route.joinedFrom.map((p) => p.note).filter(Boolean).join('\n');
    // Keep a note written since the legs were joined
    if ((route.note ?? '') !== partNotes) {
      return parts.map((p, i) => ({ ...p, note: i === 0 ? route.note : undefined }));
    }
    return parts;
  }
  if (!route.beforeCleanup) return [route];
  const { beforeCleanup, ...rest } = route;
  return [{ ...withGpsPath(rest, beforeCleanup.path), distanceMeters: beforeCleanup.distanceMeters }];
}

/** Puts back every point and leg, keeping notes, names and picked lines. */
export function undoCleanup(trip: HolidayTrip): HolidayTrip {
  const { cleanup, ...rest } = trip;
  if (!cleanup) return trip;
  return {
    ...rest,
    days: trip.days.map((day) => {
      const { strayPoints, ...restDay } = day;
      // A ride joined by cleanup and then split at a change goes back to the legs it was joined from
      const joined = new Map(
        day.entries.flatMap((e) => {
          const whole = e.kind === 'route' ? e.route.change?.whole : undefined;
          return whole?.joinedFrom ? [[whole.id, whole] as const] : [];
        })
      );
      const entries = day.entries.flatMap((e): DayEntry[] => {
        if (e.kind !== 'route') return [e];
        const whole = joined.get(e.route.change?.rideId ?? '');
        if (whole && e.route.change!.part > 0) return [];
        return undoRoute(whole ?? e.route).map((route) => ({ kind: 'route', route }));
      });
      return {
        ...withEntries(restDay, entries),
        rawPathPoints: strayPoints
          ? [...day.rawPathPoints, ...strayPoints].sort((a, b) => ms(a.time) - ms(b.time))
          : day.rawPathPoints,
      };
    }),
  };
}

export interface SplitRide {
  firstId: string;
  secondId: string;
  joined: TimelineRoute;
}

/**
 * Neighbouring rides that may be one ride Google cut in two. It could also be a change of line, so
 * the pair is only a suggestion until the joined ride fits a real line.
 */
export function findSplitRides(trip: HolidayTrip): SplitRide[] {
  if (!trip.cleanup) return [];
  const pairs: SplitRide[] = [];
  for (const day of trip.days) {
    for (let i = 1; i < day.entries.length; i++) {
      const a = day.entries[i - 1];
      const b = day.entries[i];
      if (a.kind !== 'route' || b.kind !== 'route' || !PUBLIC_TRANSPORT.has(a.route.mode)) continue;
      const [first, second] = [a.route, b.route];
      if (first.change || second.change || !follows(first, second, MAX_RIDE_GAP_METERS)) continue;
      const matches = [first.lineMatch, second.lineMatch];
      if (matches.some((m) => !m || m.dismissed || m.pickedByUser)) continue;
      if (first.transitLine !== second.transitLine && first.transitLine && second.transitLine) continue;
      if (!matches.some((m) => m?.status === 'none') && !(first.transitLine && second.transitLine)) continue;
      pairs.push({ firstId: first.id, secondId: second.id, joined: joinLegs(first, second) });
      i++;
    }
  }
  return pairs;
}

/** Joins a split ride once its two parts together fit a real line. */
export function joinSplitRide(trip: HolidayTrip, pair: SplitRide, match: TransitLineMatch): HolidayTrip {
  if (match.status === 'none' || !trip.cleanup) return trip;
  let joined = false;
  const days = trip.days.map((day) => {
    const i = day.entries.findIndex((e) => e.kind === 'route' && e.route.id === pair.firstId);
    const a = day.entries[i];
    const b = day.entries[i + 1];
    if (a?.kind !== 'route' || b?.kind !== 'route' || b.route.id !== pair.secondId) return day;
    // Split at a change of line meanwhile: joining would leave its other parts behind
    if (a.route.change || b.route.change) return day;
    joined = true;
    // Built from the legs as they are now, in case a note was added meanwhile
    const route = recordLineMatch(joinLegs(a.route, b.route), match);
    return withEntries(day, [
      ...day.entries.slice(0, i),
      { kind: 'route', route },
      ...day.entries.slice(i + 2),
    ]);
  });
  return joined
    ? { ...trip, days, cleanup: { ...trip.cleanup, joinedLegs: trip.cleanup.joinedLegs + 1 } }
    : trip;
}
