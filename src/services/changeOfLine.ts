import type {
  HolidayTrip,
  LatLng,
  TimelineRoute,
  TransitLineCandidate,
  TransitLineMatch,
  TransitWay,
} from '../types/sketchbook';
import { haversineMeters } from '../utils/geo';
import {
  lineLabel,
  matchPreparedLines,
  maxOffTrackMeters,
  OSM_ROUTE_TYPES,
  projectOntoTrack,
  recordLineMatch,
  reusePick,
  sameTrip,
  SEARCH_RADIUS_METERS,
  thinOut,
  tieMarginMeters,
  typicalOffTrack,
  type PreparedLine,
} from './transitMatcher';
import { withEntries } from './tripAssembler';

/**
 * Finds the lines of a ride the Timeline recorded as one, but that had a change of line. The ride
 * is split where two lines meet and each part is matched as an ordinary ride. Pure: no network.
 */

const MAX_CHANGE_WALK_METERS = 300;
const MIN_RIDE_METERS = 1000;
/** Longer rides bring back more track than the public servers and a slow computer can handle. */
const MAX_RIDE_METERS = 100_000;
/** Nobody changes line for less than this */
const MIN_PART_METERS = 250;
const MAX_WAYS = 4;
/** Fewer GPS points on the way than this say too little to decide without asking */
const MIN_TRAIL_POINTS = 2;
/** Enough of the trail to compare ways by; the best ones are then checked against all of it */
const COMPARE_POINTS = 24;
const WAY_PATH_POINTS = 120;
/** Big cities have millions of combinations, so only the best few are ever kept */
const KEEP_COMBINATIONS = 300;

const trailOf = (route: TimelineRoute) => route.path.slice(1, -1);

/** Rides that fit no single line and have not been checked for a change of line. */
export function needsChangeLookup(route: TimelineRoute): boolean {
  const match = route.lineMatch;
  if (!OSM_ROUTE_TYPES[route.mode] || route.mode === 'FERRY' || route.change) return false;
  if (match?.status !== 'none' || match.dismissed || match.changesChecked) return false;
  const straight = haversineMeters(route.startCoords, route.endCoords);
  return straight >= MIN_RIDE_METERS && straight <= MAX_RIDE_METERS;
}

// ---------- finding ways ----------

/** A stretch of one line, from one of its stops to a later one. */
interface Stretch {
  line: PreparedLine;
  from: number;
  to: number;
  meters: number;
  /** How far each trail point is from this stretch */
  offs: number[];
}

/** A stretch joined to a stop of another line. */
interface Link {
  stretch?: Stretch;
  /** Stop on the other line */
  stop: number;
  walk: number;
  /** Metres between the ride's own end and the stop used there */
  gap: number;
}

interface Combination {
  stretches: Stretch[];
  /** Metres off the trail plus everything else that speaks against it; lower is better */
  score: number;
}

/** Measures stretches against the trail, comparing each point with each line and stop only once. */
function stretchMaker(trail: LatLng[]) {
  const measured = new Map<
    PreparedLine,
    { onLine: Array<{ along: number; offMeters: number }>; toStop: number[][] }
  >();
  return (line: PreparedLine, from: number, to: number): Stretch => {
    let known = measured.get(line);
    if (!known) {
      known = { onLine: trail.map((p) => projectOntoTrack(line.track, p)), toStop: [] };
      measured.set(line, known);
    }
    const { onLine, toStop } = known;
    for (const stop of [from, to]) {
      toStop[stop] ??= trail.map((p) => haversineMeters(p, line.stops[stop].coords));
    }
    const a = line.stops[from];
    const b = line.stops[to];
    const inside = (along: number) => along >= a.along && along <= b.along;
    const offs = onLine.map(({ along, offMeters }, i) =>
      inside(along) || (line.lap && inside(along + line.lap))
        ? offMeters
        : Math.min(toStop[from][i], toStop[to][i])
    );
    return { line, from, to, meters: b.along - a.along, offs };
  };
}

interface Hop {
  from: number;
  to: number;
  walk: number;
}

/** Where one line can be left for another: each stop with the nearest stop of the other line. */
function findHops(a: PreparedLine, b: PreparedLine): Hop[] {
  const hops: Hop[] = [];
  const once = b.lap ? b.stops.length / 2 : b.stops.length;
  a.stops.forEach((stop, from) => {
    let to = -1;
    let walk = Infinity;
    for (let i = 0; i < once; i++) {
      // Saves most of the exact distances; 0.003 degrees is over 300 m
      if (Math.abs(b.stops[i].coords.lat - stop.coords.lat) > 0.003) continue;
      const meters = haversineMeters(stop.coords, b.stops[i].coords);
      if (meters < walk) {
        walk = meters;
        to = i;
      }
    }
    if (walk > MAX_CHANGE_WALK_METERS) return;
    hops.push({ from, to, walk });
    if (b.lap) hops.push({ from, to: to + once, walk });
  });
  return hops;
}

/** Lines sharing the same track give the same link, so one of them is enough to compare ways. */
function keepOneOfEach(links: Link[]): Link[] {
  const best = new Map<string, Link>();
  for (const link of links) {
    const shape = link.stretch
      ? [link.stretch.meters / 100, ...link.stretch.offs.map((m) => m / 50)].map(Math.round).join()
      : '';
    const key = `${link.stop}|${shape}`;
    const other = best.get(key);
    if (!other || link.gap + link.walk < other.gap + other.walk) best.set(key, link);
  }
  return [...best.values()];
}

function nearestStops(line: PreparedLine, p: LatLng): { stops: number[]; gap: number } | null {
  const gaps = line.stops.map((s) => haversineMeters(s.coords, p));
  const gap = Math.min(...gaps);
  if (gap > SEARCH_RADIUS_METERS) return null;
  // A loop line has its nearest stop twice
  return { gap, stops: gaps.flatMap((g, i) => (g <= gap + 1 ? [i] : [])) };
}

/** Every way to string two or three lines together between the ride's ends, best first. */
function findCombinations(route: TimelineRoute, lines: PreparedLine[], changes: 1 | 2): Combination[] {
  const trail = thinOut(trailOf(route), COMPARE_POINTS);
  const makeStretch = stretchMaker(trail);
  const straight = haversineMeters(route.startCoords, route.endCoords);
  const longest = Math.max(straight, route.distanceMeters || 0) * 2.2 + 1500;
  const limit = maxOffTrackMeters(route.mode);
  const margin = tieMarginMeters(route.mode);
  const labels = new Map(lines.map((line) => [line, lineLabel(line.tags)]));
  const isSameLine = (a: PreparedLine, b: PreparedLine) => labels.get(a) === labels.get(b);

  const starts = lines.flatMap((line) => {
    const near = nearestStops(line, route.startCoords);
    return near ? [{ line, stop: near.stops[0], gap: near.gap }] : [];
  });
  const ends = lines.flatMap((line) => {
    const near = nearestStops(line, route.endCoords);
    return near ? near.stops.map((stop) => ({ line, stop, gap: near.gap })) : [];
  });

  const isPart = (line: PreparedLine, from: number, to: number) =>
    to > from && line.stops[to].along - line.stops[from].along >= MIN_PART_METERS;

  let found: Array<{ stretches: Stretch[]; rough: number; extra: number }> = [];
  let worstKept = Infinity;
  const keepBest = () => {
    found = found.sort((a, b) => a.rough - b.rough).slice(0, KEEP_COMBINATIONS);
    if (found.length === KEEP_COMBINATIONS) worstKept = found[found.length - 1].rough;
  };
  for (const line of lines) {
    const into = keepOneOfEach(
      starts
        .filter((start) => !isSameLine(start.line, line))
        .flatMap((start) =>
          findHops(start.line, line)
            .filter((hop) => isPart(start.line, start.stop, hop.from))
            .map((hop) => ({
              stretch: makeStretch(start.line, start.stop, hop.from),
              stop: hop.to,
              walk: hop.walk,
              gap: start.gap,
            }))
        )
    );
    if (into.length === 0) continue;

    const outOf: Link[] =
      changes === 1
        ? ends.filter((end) => end.line === line).map((end) => ({ stop: end.stop, walk: 0, gap: end.gap }))
        : keepOneOfEach(
            ends
              .filter((end) => !isSameLine(end.line, line))
              .flatMap((end) =>
                findHops(line, end.line)
                  .filter((hop) => isPart(end.line, hop.to, end.stop))
                  .map((hop) => ({
                    stretch: makeStretch(end.line, hop.to, end.stop),
                    stop: hop.from,
                    walk: hop.walk,
                    gap: end.gap,
                  }))
              )
          );

    const onThisLine = new Map<string, Stretch>();
    for (const a of into) {
      for (const b of outOf) {
        if (!isPart(line, a.stop, b.stop)) continue;
        const meters =
          a.stretch!.meters + line.stops[b.stop].along - line.stops[a.stop].along + (b.stretch?.meters ?? 0);
        if (meters > longest) continue;
        // What speaks against a way besides the trail, in metres so it can be added to it
        let extra = (a.gap + b.gap) * 0.15 + (a.walk + b.walk) * 0.1 + (meters - straight) * 0.01;
        if (route.distanceMeters > straight * 1.05) {
          const difference = Math.abs(meters - route.distanceMeters) / route.distanceMeters;
          extra += Math.min(1, Math.max(0, difference - 0.15)) * margin * 2;
        }
        if (extra >= worstKept) continue;

        const key = `${a.stop}|${b.stop}`;
        const middle = onThisLine.get(key) ?? makeStretch(line, a.stop, b.stop);
        onThisLine.set(key, middle);
        // Stops adding up as soon as it is worse than what there is already
        const tooMuch = (worstKept - extra) * trail.length;
        let sum = 0;
        for (let i = 0; i < trail.length && sum < tooMuch; i++) {
          let off = Math.min(a.stretch!.offs[i], middle.offs[i], limit * 3);
          if (b.stretch && b.stretch.offs[i] < off) off = b.stretch.offs[i];
          sum += off;
        }
        const rough = sum / (trail.length || 1) + extra;
        if (rough >= worstKept) continue;
        found.push({ stretches: [a.stretch!, middle, ...(b.stretch ? [b.stretch] : [])], rough, extra });
        if (found.length >= KEEP_COMBINATIONS * 4) keepBest();
      }
    }
  }

  keepBest();
  return found
    .map(({ stretches, extra }) => {
      const offs = trail.map((_, i) => Math.min(...stretches.map((s) => s.offs[i])));
      const off = offs.length > 0 ? typicalOffTrack(offs) : 0;
      return { stretches, off, score: off + extra };
    })
    .filter(({ off }) => off <= limit)
    .sort((a, b) => a.score - b.score);
}

/** Shares the trail out over the stretches in travel order, each point to where it fits best. */
function shareOutTrail(trail: LatLng[], stretches: Stretch[]): Array<{ points: LatLng[]; offs: number[] }> {
  const shares = stretches.map(() => ({ points: [] as LatLng[], offs: [] as number[] }));
  if (trail.length === 0) return shares;
  const makeStretch = stretchMaker(trail);
  const offs = stretches.map((s) => makeStretch(s.line, s.from, s.to).offs);
  const capped = (s: number, i: number) => Math.min(offs[s][i], 1000);

  // cost[s] is the least total distance when the points so far end on stretch s
  let cost = stretches.map((_, s) => capped(s, 0));
  const cameFrom: number[][] = [[]];
  for (let i = 1; i < trail.length; i++) {
    let best = 0;
    const from = cost.map((c, s) => {
      if (c < cost[best]) best = s;
      return best;
    });
    cost = from.map((f, s) => cost[f] + capped(s, i));
    cameFrom.push(from);
  }

  let s = cost.indexOf(Math.min(...cost));
  for (let i = trail.length - 1; i >= 0; i--) {
    shares[s].points.unshift(trail[i]);
    shares[s].offs.unshift(offs[s][i]);
    if (i > 0) s = cameFrom[i][s];
  }
  return shares;
}

/** A time part of the way between two others, written the same way. */
function timeBetween(start: string, end: string, share: number): string {
  const hasZone = /(Z|[+-]\d\d:?\d\d)$/.test(start);
  const ms = (time: string) => Date.parse(hasZone ? time : `${time}Z`);
  const at = new Date(ms(start) + (ms(end) - ms(start)) * share).toISOString();
  return hasZone ? at : at.slice(0, 19);
}

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function changeText(from: string, to: string, minutesIn: number): string {
  const [a, b] = [from, to].map((name) => (name === 'Unnamed stop' ? '' : name));
  // Without names, the time is what tells one place to change from another
  if (!a && !b) return `Change of line after about ${minutesIn} min`;
  if (!a || !b || plain(a) === plain(b)) return `Change at ${a || b}`;
  // One station, named in English on one line and only in the local script on the other
  const [aLatin, bLatin] = [a, b].map((name) => /\p{Script=Latin}/u.test(name));
  if (aLatin !== bLatin) return `Change at ${aLatin ? a : b}`;
  return `Change from ${a} to ${b}`;
}

/** The line a part of a way is named after: the clear one, or the best of several. */
export function mainLine(part: TimelineRoute): TransitLineCandidate {
  const { candidates, chosenOsmId } = part.lineMatch!;
  return candidates.find((c) => c.osmId === chosenOsmId) ?? candidates[0];
}

const lineOf = (part: TimelineRoute) => mainLine(part).line;

/** "Karasuma Line, then Tozai Line" */
export const wayName = (way: TransitWay) => way.parts.map(lineOf).join(', then ');

/** The parts of a ride with each one's own lines looked up, or null when a part fits no line. */
function makeParts(
  route: TimelineRoute,
  { stretches }: Combination,
  lines: PreparedLine[]
): TimelineRoute[] | null {
  const shares = shareOutTrail(trailOf(route), stretches);
  // Points that do not count against the whole way should not count against its parts either
  const allOffs = shares.flatMap((s) => s.offs).sort((a, b) => a - b);
  const worst = allOffs.length >= 3 ? allOffs[Math.floor(allOffs.length * 0.75) - 1] : Infinity;
  const total = stretches.reduce((sum, s) => sum + s.meters, 0);
  const last = stretches.length - 1;

  let before = 0;
  const parts: TimelineRoute[] = [];
  for (let i = 0; i <= last; i++) {
    const { line, from, to, meters } = stretches[i];
    const begin = before / total;
    before += meters;
    const end = i === last ? 1 : before / total;
    const share = (whole: number) => Math.round(whole * end) - Math.round(whole * begin);
    const startCoords = i === 0 ? route.startCoords : line.stops[from].coords;
    const endCoords = i === last ? route.endCoords : line.stops[to].coords;
    const previous = stretches[i - 1];
    const part: TimelineRoute = {
      id: i === 0 ? route.id : `${route.id}~${i + 1}`,
      mode: route.mode,
      rawActivityType: route.rawActivityType,
      startTime: i === 0 ? route.startTime : timeBetween(route.startTime, route.endTime, begin),
      endTime: i === last ? route.endTime : timeBetween(route.startTime, route.endTime, end),
      durationMinutes: share(route.durationMinutes),
      distanceMeters: share(route.distanceMeters),
      startCoords,
      endCoords,
      path: [startCoords, ...shares[i].points, endCoords],
      change: {
        rideId: route.id,
        part: i,
        at:
          previous &&
          changeText(
            previous.line.stops[previous.to].name,
            line.stops[from].name,
            Math.round(route.durationMinutes * begin)
          ),
      },
    };
    const goodPoints = shares[i].points.filter((_, k) => shares[i].offs[k] <= worst);
    const match = matchPreparedLines({ ...part, path: [startCoords, ...goodPoints, endCoords] }, lines, {
      start: i === 0 ? SEARCH_RADIUS_METERS : MAX_CHANGE_WALK_METERS,
      end: i === last ? SEARCH_RADIUS_METERS : MAX_CHANGE_WALK_METERS,
    });
    if (match.status === 'none') return null;
    parts.push({
      ...part,
      lineMatch: {
        ...match,
        candidates: match.candidates.map((c) => ({ ...c, path: thinOut(c.path, WAY_PATH_POINTS) })),
      },
    });
  }
  return parts;
}

/**
 * A name the Timeline or the user gave the ride has to be one of its lines. That part keeps the
 * name; null when no part fits it.
 */
function withGivenName(route: TimelineRoute, parts: TimelineRoute[], lines: PreparedLine[]): TimelineRoute[] | null {
  const given = route.transitLine?.trim();
  if (!given) return parts;
  for (const part of parts) {
    const match = part.lineMatch!;
    const offered = new Set(match.candidates.map((c) => c.osmId));
    const named = matchPreparedLines(
      { ...part, transitLine: given, path: [part.startCoords, part.endCoords] },
      lines.filter((line) => offered.has(line.osmId))
    );
    if (named.status !== 'matched') continue;
    const lineMatch: TransitLineMatch = { ...match, status: 'matched', chosenOsmId: named.chosenOsmId };
    return parts.map((p) => (p === part ? { ...part, transitLine: given, lineMatch } : p));
  }
  return null;
}

/** The same lines, changing at about the same places. */
function isSameWay(way: TransitWay, parts: TimelineRoute[]): boolean {
  return (
    way.parts.length === parts.length &&
    way.parts.every(
      (part, i) =>
        part.lineMatch!.candidates.some((c) => c.line === lineOf(parts[i])) &&
        (i === 0 || haversineMeters(part.startCoords, parts[i].startCoords) <= SEARCH_RADIUS_METERS)
    )
  );
}

/** Ways to make a ride with one or two changes, and whether one is clear or the user has to say. */
export function findChanges(route: TimelineRoute, lines: PreparedLine[], changes: 1 | 2): TransitLineMatch {
  const margin = tieMarginMeters(route.mode);
  const ways: Array<TransitWay & { score: number }> = [];
  for (const combination of findCombinations(route, lines, changes).slice(0, 80)) {
    // Ways that fit clearly worse are not worth offering
    if (ways.length === MAX_WAYS) break;
    if (ways.length > 0 && combination.score > ways[0].score + margin * 2) break;
    const unnamed = makeParts(route, combination, lines);
    const parts = unnamed && withGivenName(route, unnamed, lines);
    if (!parts) continue;
    if (ways.some((way) => isSameWay(way, parts))) continue;
    ways.push({
      // The number keeps ids apart when the lines and the names of the stops are the same
      id: `${ways.length + 1}: ${parts.map(lineOf).join(' > ')}`,
      parts,
      score: combination.score,
    });
  }
  if (ways.length === 0) return { status: 'none', candidates: [], changesChecked: true };

  const runnerUpIsClose = ways.length > 1 && ways[1].score <= ways[0].score + margin;
  const clear = trailOf(route).length >= MIN_TRAIL_POINTS && !runnerUpIsClose;
  return {
    status: clear ? 'matched' : 'choose',
    candidates: [],
    changesChecked: true,
    ways: ways.map(({ id, parts }) => ({ id, parts })),
    ...(clear && { chosenWay: ways[0].id }),
  };
}

/**
 * One or two GPS points to look for a middle line near: ones that no line from either end passes,
 * or halfway when they all do.
 */
export function middlePoints(route: TimelineRoute, lines: PreparedLine[]): LatLng[] {
  const trail = trailOf(route);
  if (trail.length < MIN_TRAIL_POINTS) return [];
  const limit = maxOffTrackMeters(route.mode);
  const unexplained = trail.filter((p) =>
    lines.every((line) => projectOntoTrack(line.track, p).offMeters > limit)
  );
  const from = unexplained.length > 0 ? unexplained : [trail[Math.floor(trail.length / 2)]];
  return [...new Set([from[Math.floor(from.length / 3)], from[Math.floor((from.length * 2) / 3)]])];
}

// ---------- using ways in a trip ----------

/**
 * The ride split into the parts of one of its ways, each drawn on its own line. A way the user
 * picked names its lines, so its parts do not ask about them again.
 */
function splitRide(route: TimelineRoute, match: TransitLineMatch, wayId: string): TimelineRoute[] {
  const way = match.ways?.find((w) => w.id === wayId);
  if (!way) return [route];
  const whole: TimelineRoute = { ...route, lineMatch: { ...match, status: 'matched', chosenWay: wayId } };
  return way.parts.map((part, i) => {
    const lines: TransitLineMatch = match.pickedByUser
      ? { ...part.lineMatch!, status: 'matched', chosenOsmId: mainLine(part).osmId }
      : part.lineMatch!;
    const first = { startUtc: route.startUtc, note: route.note, change: { ...part.change!, whole } };
    return recordLineMatch({ ...part, lineMatch: undefined, ...(i === 0 && first) }, lines);
  });
}

/** Replaces a ride, split or not, given the ride as it was recorded. */
function replaceRide(
  trip: HolidayTrip,
  rideId: string,
  replace: (whole: TimelineRoute) => TimelineRoute[]
): HolidayTrip {
  const belongs = (route: TimelineRoute) => (route.change?.rideId ?? route.id) === rideId;
  return {
    ...trip,
    days: trip.days.map((day) => {
      const first = day.entries.find((e) => e.kind === 'route' && belongs(e.route));
      if (first?.kind !== 'route') return day;
      const whole = first.route.change ? first.route.change.whole : first.route;
      if (!whole) return day;
      const routes = replace(whole);
      return withEntries(
        day,
        day.entries.flatMap((e) => {
          if (e === first) return routes.map((route) => ({ kind: 'route' as const, route }));
          return e.kind === 'route' && belongs(e.route) ? [] : [e];
        })
      );
    }),
  };
}

const routesOf = (trip: HolidayTrip) =>
  trip.days.flatMap((d) => d.entries.flatMap((e) => (e.kind === 'route' ? [e.route] : [])));

/** The way in a ride's list that the user picked for the same trip before, there or back. */
function wayPickedBefore(route: TimelineRoute, others: TimelineRoute[]): string | undefined {
  const offered = route.lineMatch?.status === 'choose' ? route.lineMatch.ways : undefined;
  if (!offered) return undefined;
  for (const other of others) {
    const whole = other.change?.whole;
    const picked = whole?.lineMatch;
    if (!whole || !picked?.pickedByUser || !sameTrip(route, whole)) continue;
    const names = picked.ways?.find((w) => w.id === picked.chosenWay)?.parts.map(lineOf);
    if (!names) continue;
    const isWayBack =
      haversineMeters(route.startCoords, whole.startCoords) >
      haversineMeters(route.startCoords, whole.endCoords);
    if (isWayBack) names.reverse();
    const same = offered.find(
      (way) =>
        way.parts.length === names.length &&
        way.parts.every((part, i) => part.lineMatch!.candidates.some((c) => c.line === names[i]))
    );
    if (same) return same.id;
  }
  return undefined;
}

/** Settles rides waiting for an answer the user already gave for the same trip. */
function reuseAnswers(trip: HolidayTrip): HolidayTrip {
  const routes = routesOf(trip);
  let next = trip;
  for (const route of routes) {
    const wayId = wayPickedBefore(route, routes);
    if (wayId) next = replaceRide(next, route.id, (whole) => splitRide(whole, { ...whole.lineMatch!, pickedByUser: true }, wayId));
  }
  return next;
}

/** Records what looking for changes found: the ride is split straight away when one way is clear. */
export function recordWays(trip: HolidayTrip, rideId: string, match: TransitLineMatch): HolidayTrip {
  const known = routesOf(trip);
  return reuseAnswers(
    replaceRide(trip, rideId, (whole) =>
      match.status === 'matched' && match.chosenWay
        ? splitRide(whole, match, match.chosenWay).map((part) => reusePick(part, known))
        : [{ ...whole, lineMatch: match }]
    )
  );
}

/** Splits a ride the way the user says it went, also when it was split another way before. */
export function chooseWay(trip: HolidayTrip, rideId: string, wayId: string): HolidayTrip {
  return reuseAnswers(
    replaceRide(trip, rideId, (whole) =>
      splitRide(whole, { ...whole.lineMatch!, pickedByUser: true }, wayId)
    )
  );
}

/** Puts a split ride back as the phone recorded it, and stops it being split again by itself. */
export function putBackRide(trip: HolidayTrip, rideId: string): HolidayTrip {
  return replaceRide(trip, rideId, (whole) => [
    { ...whole, lineMatch: { status: 'none', candidates: [], dismissed: true } },
  ]);
}
