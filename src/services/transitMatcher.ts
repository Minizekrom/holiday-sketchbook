import type {
  LatLng,
  TimelineRoute,
  TransitLineCandidate,
  TransitLineMatch,
  TransitStop,
  TransportMode,
} from '../types/sketchbook';
import { haversineMeters } from '../utils/geo';

/**
 * Works out which real public transport line a leg was on, from OpenStreetMap route relations
 * (as Overpass returns them with `out geom`), and cuts that line's track to the part ridden.
 * Pure: no network, so it can be tested with made-up lines.
 */

export interface OverpassMember {
  type: 'node' | 'way' | 'relation';
  ref: number;
  role: string;
  lat?: number;
  lon?: number;
  geometry?: Array<{ lat: number; lon: number } | null>;
}

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  members?: OverpassMember[];
}

/** OpenStreetMap `route=` values worth trying for each way of travelling. */
export const OSM_ROUTE_TYPES: Partial<Record<TransportMode, string[]>> = {
  BUS: ['bus', 'trolleybus', 'coach', 'minibus'],
  // Some streetcars (Kyoto's Randen) are mapped as trains
  TRAM: ['tram', 'light_rail', 'train'],
  SUBWAY: ['subway', 'light_rail', 'monorail', 'train'],
  TRAIN: ['train', 'light_rail', 'subway', 'monorail', 'railway'],
  FERRY: ['ferry'],
};

/** How far the Timeline's start or end may be from the stop actually used. */
export const SEARCH_RADIUS_METERS = 600;

/** How far the GPS trail may stray from the line's track on average. */
export function maxOffTrackMeters(mode: TransportMode): number {
  return mode === 'BUS' || mode === 'TRAM' ? 120 : 260;
}

/** Lines whose fit is this close to the best are too close to call. */
export function tieMarginMeters(mode: TransportMode): number {
  return mode === 'BUS' || mode === 'TRAM' ? 25 : 60;
}

/** Faster than this on average, stops included, and it was not this kind of line. */
const TOP_AVERAGE_SPEED: Record<string, number> = {
  bus: 28,
  trolleybus: 20,
  minibus: 28,
  coach: 32,
  tram: 20,
  subway: 28,
  monorail: 28,
  light_rail: 28,
  ferry: 25,
};

/** Share of the trail that may be plain wrong without spoiling the fit. */
const WORST_SHARE = 0.25;

const MAX_CHOICES = 4;
const MAX_PATH_POINTS = 250;

// ---------- geometry ----------

interface XY {
  x: number;
  y: number;
}

/** Flat metres around a reference latitude; fine over the few km of a ride. */
function toXY(p: LatLng, refLat: number): XY {
  return {
    x: p.lng * 111320 * Math.cos((refLat * Math.PI) / 180),
    y: p.lat * 110540,
  };
}

export interface Track {
  points: LatLng[];
  /** Metres along the track to each point */
  along: number[];
}

function makeTrack(points: LatLng[]): Track {
  const along = [0];
  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1] + haversineMeters(points[i - 1], points[i]));
  }
  return { points, along };
}

/** Where on the track a point lands: metres along it, and how far off it the point is. */
export function projectOntoTrack(track: Track, p: LatLng): { along: number; offMeters: number } {
  const { points, along } = track;
  if (points.length === 1) return { along: 0, offMeters: haversineMeters(points[0], p) };
  const P = toXY(p, p.lat);
  let best = { along: 0, offMeters: Infinity };
  for (let i = 1; i < points.length; i++) {
    const A = toXY(points[i - 1], p.lat);
    const B = toXY(points[i], p.lat);
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((P.x - A.x) * dx + (P.y - A.y) * dy) / len2));
    const off = Math.hypot(A.x + t * dx - P.x, A.y + t * dy - P.y);
    if (off < best.offMeters) {
      best = { along: along[i - 1] + t * (along[i] - along[i - 1]), offMeters: off };
    }
  }
  return best;
}

function pointAt(track: Track, at: number): LatLng {
  const { points, along } = track;
  if (at <= 0) return points[0];
  for (let i = 1; i < points.length; i++) {
    if (along[i] >= at) {
      const span = along[i] - along[i - 1];
      const t = span === 0 ? 0 : (at - along[i - 1]) / span;
      return {
        lat: points[i - 1].lat + t * (points[i].lat - points[i - 1].lat),
        lng: points[i - 1].lng + t * (points[i].lng - points[i - 1].lng),
      };
    }
  }
  return points[points.length - 1];
}

/** The part of the track between two distances along it. */
export function sliceTrack(track: Track, from: number, to: number): LatLng[] {
  const result: LatLng[] = [pointAt(track, from)];
  for (let i = 0; i < track.points.length; i++) {
    if (track.along[i] > from && track.along[i] < to) result.push(track.points[i]);
  }
  result.push(pointAt(track, to));
  return result;
}

export function thinOut(points: LatLng[], maxPoints: number): LatLng[] {
  if (points.length <= maxPoints) return points;
  const step = (points.length - 1) / (maxPoints - 1);
  const result: LatLng[] = [];
  for (let i = 0; i < maxPoints - 1; i++) result.push(points[Math.round(i * step)]);
  result.push(points[points.length - 1]);
  return result;
}

/**
 * Joins a line's ways into one track in travel order. Each way is turned round when its far
 * end is the one nearer the track so far; small gaps between ways are just bridged.
 */
export function chainWays(ways: LatLng[][]): LatLng[] {
  const usable = ways.filter((w) => w.length >= 2);
  if (usable.length === 0) return [];
  let first = usable[0];
  if (usable.length > 1) {
    const next = usable[1];
    const gapIfKept = Math.min(
      haversineMeters(first[first.length - 1], next[0]),
      haversineMeters(first[first.length - 1], next[next.length - 1])
    );
    const gapIfTurned = Math.min(
      haversineMeters(first[0], next[0]),
      haversineMeters(first[0], next[next.length - 1])
    );
    if (gapIfTurned < gapIfKept) first = [...first].reverse();
  }
  const result = [...first];
  for (const way of usable.slice(1)) {
    const end = result[result.length - 1];
    const w =
      haversineMeters(end, way[way.length - 1]) < haversineMeters(end, way[0])
        ? [...way].reverse()
        : way;
    const startsAtEnd = haversineMeters(end, w[0]) < 1;
    result.push(...(startsAtEnd ? w.slice(1) : w));
  }
  return result;
}

// ---------- reading OpenStreetMap lines ----------

const UNNAMED = 'Unnamed stop';

interface LineStop {
  name: string;
  coords: LatLng;
}

function isStopRole(role: string): boolean {
  return role.startsWith('stop') || role.startsWith('platform');
}

function memberCoords(m: OverpassMember): LatLng | null {
  if (m.lat !== undefined && m.lon !== undefined) return { lat: m.lat, lng: m.lon };
  const pts = (m.geometry ?? []).filter((g): g is { lat: number; lon: number } => Boolean(g));
  if (pts.length === 0) return null;
  const lat = pts.reduce((s, g) => s + g.lat, 0) / pts.length;
  const lng = pts.reduce((s, g) => s + g.lon, 0) / pts.length;
  return { lat, lng };
}

function placeName(tags: Record<string, string> | undefined): string | undefined {
  return tags?.['name:en'] || tags?.name || undefined;
}

/** A stop and its platform are usually both listed; keep one of each pair. */
function mergeStopPairs<T extends LineStop>(stops: T[]): T[] {
  const result: T[] = [];
  for (const s of stops) {
    const prev = result[result.length - 1];
    const sameName = prev && prev.name === s.name && s.name !== UNNAMED;
    if (prev && (sameName || haversineMeters(prev.coords, s.coords) < 60)) {
      if (prev.name === UNNAMED && s.name !== UNNAMED) prev.name = s.name;
      continue;
    }
    result.push({ ...s });
  }
  return result;
}

const MODE_WORD: Record<string, string> = {
  bus: 'Bus',
  trolleybus: 'Trolleybus',
  coach: 'Coach',
  minibus: 'Bus',
  tram: 'Tram',
  ferry: 'Ferry',
};

/** A short name for the line, e.g. "Bus 12", "S1", "Yamanote Line". */
export function lineLabel(tags: Record<string, string>): string {
  const ref = tags.ref?.trim();
  const rawName = (tags['name:en'] || tags.name || '').trim();
  // Names often read "Bus 12: Airport => Centre" or "Yamanote Line (inner loop)"
  const name = rawName
    .replace(/\s*[(（][^)）]*[)）]/g, '')
    .split(/:|=>|→|⇒/)[0]
    .trim();
  const word = MODE_WORD[tags.route ?? ''];
  if (word && ref) return `${word} ${ref}`;
  return name || ref || 'Unnamed line';
}

function lineColor(tags: Record<string, string>): string | undefined {
  const c = tags.colour?.trim();
  if (!c) return undefined;
  const hex = c.startsWith('#') ? c : `#${c}`;
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex) ? hex : undefined;
}

const FILLER_WORDS = new Set(['bus', 'line', 'tram', 'train', 'route', 'subway', 'metro', 'no', 'the']);

/** The words that tell lines apart: "Kyoto City Bus 205" → kyoto, city, 205. */
function lineWords(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w && !FILLER_WORDS.has(w))
  );
}

const isNumber = (w: string) => /^\p{N}+$/u.test(w);

/**
 * How well a line name the Timeline (or the user) gave fits a candidate: the number of words they
 * share, or 0 when they plainly differ. Route numbers must agree ("Bus 205" is not "Bus 5"); other
 * words only need to overlap ("Karasuma Subway Line" fits "Kyoto Municipal Subway Karasuma Line").
 */
function nameFit(given: string, candidate: TransitLineCandidate, tags?: Record<string, string>): number {
  const g = lineWords(given);
  let best = 0;
  for (const option of [candidate.line, tags?.ref, tags?.name, tags?.['name:en']]) {
    if (!option) continue;
    const o = lineWords(option);
    const gNums = [...g].filter(isNumber);
    const oNums = [...o].filter(isNumber);
    if (gNums.length > 0 && oNums.length > 0 && !gNums.some((n) => o.has(n))) continue;
    const shared = [...o].filter((w) => g.has(w)).length;
    best = Math.max(best, shared);
  }
  return best;
}

/** Average distance off the track, leaving out the worst points: one bad GPS fix is not evidence. */
export function typicalOffTrack(offs: number[]): number {
  const sorted = [...offs].sort((a, b) => a - b);
  const drop = sorted.length >= 3 ? Math.ceil(sorted.length * WORST_SHARE) : 0;
  const kept = sorted.slice(0, sorted.length - drop);
  return kept.reduce((sum, m) => sum + m, 0) / kept.length;
}

interface FittedLine {
  candidate: TransitLineCandidate;
  tags: Record<string, string>;
  /** Metres off the track plus everything else that speaks against the line; lower is better */
  score: number;
}

/** What speaks against a line besides the trail, in metres so it can be added to it. */
function doubts(
  route: TimelineRoute,
  routeType: string,
  stopGaps: number,
  riddenLength: number,
  straight: number
): number {
  const margin = tieMarginMeters(route.mode);
  // A line that stops closer to where the ride began and ended is more likely
  let total = stopGaps * 0.15;
  // The Timeline's own distance, when it is more than the straight line between the ends
  if (route.distanceMeters > straight * 1.05) {
    const difference = Math.abs(riddenLength - route.distanceMeters) / route.distanceMeters;
    total += Math.min(1, Math.max(0, difference - 0.15)) * margin * 2;
  }
  const topSpeed = TOP_AVERAGE_SPEED[routeType];
  if (topSpeed && route.durationMinutes >= 3 && riddenLength / (route.durationMinutes * 60) > topSpeed) {
    total += margin * 2;
  }
  // The first kind listed is what the Timeline said; the others are only sometimes mapped that way
  if (routeType !== OSM_ROUTE_TYPES[route.mode]?.[0]) total += margin * 1.2;
  return total;
}

/** An OpenStreetMap line with its track joined up and its stops placed along it, in travel order. */
export interface PreparedLine {
  osmId: number;
  tags: Record<string, string>;
  track: Track;
  /** Pieces of track the whole line is mapped with, also outside the area asked about */
  wayCount: number;
  /** On a loop line every stop is here twice, once for each time round */
  stops: Array<LineStop & { along: number; offMeters: number }>;
  /** Metres once round, for a loop line */
  lap?: number;
}

function prepareLine(
  relation: OverpassElement,
  tagsOf: Map<string, Record<string, string>>
): PreparedLine | null {
  const tags = relation.tags ?? {};
  const members = relation.members ?? [];

  const ways = members
    .filter((m) => m.type === 'way' && !isStopRole(m.role) && m.geometry)
    .map((m) =>
      (m.geometry ?? [])
        .filter((g): g is { lat: number; lon: number } => Boolean(g))
        .map((g) => ({ lat: g.lat, lng: g.lon }))
    );
  let points = chainWays(ways);
  if (points.length < 2) return null;

  const stops = mergeStopPairs(
    members
      .filter((m) => isStopRole(m.role))
      .map((m) => {
        const coords = memberCoords(m);
        if (!coords) return null;
        return { name: placeName(tagsOf.get(`${m.type}/${m.ref}`)) ?? UNNAMED, coords };
      })
      .filter((s): s is LineStop => s !== null)
  );

  let track = makeTrack(points);
  // A loop line ends where it starts, and a ride on it may pass that point
  const isLoop = haversineMeters(points[0], points[points.length - 1]) < 150 && stops.length >= 3;

  // Stops are listed in travel order, so they say which way round the track runs
  if (stops.length >= 2) {
    const along = stops.map((s) => projectOntoTrack(track, s.coords).along);
    let backwards = along[0] > along[along.length - 1];
    if (isLoop) {
      // Any stop may come just before the point where the track starts, so let every step count:
      // less than half a lap on is forwards
      const lap = track.along[track.along.length - 1];
      const forwards = along.filter((m, i) => i > 0 && (m - along[i - 1] + lap) % lap < lap / 2);
      backwards = forwards.length < (along.length - 1) / 2;
    }
    if (backwards) {
      points = [...points].reverse();
      track = makeTrack(points);
    }
  }

  // Some lines list all their stops first and then all their platforms, so sort and pair them again
  const placed = mergeStopPairs(
    stops
      .map((s) => ({ ...s, ...projectOntoTrack(track, s.coords) }))
      .filter((s) => s.offMeters < SEARCH_RADIUS_METERS)
      .sort((a, b) => a.along - b.along)
  );
  const wayCount = members.filter((m) => m.type === 'way' && !isStopRole(m.role)).length;
  if (!isLoop) return { osmId: relation.id, tags, track, wayCount, stops: placed };
  // Go round twice, so getting off after the loop's start comes after getting on
  const lap = track.along[track.along.length - 1];
  return {
    osmId: relation.id,
    tags,
    wayCount,
    track: makeTrack([...points, ...points.slice(1)]),
    stops: [...placed, ...placed.map((s) => ({ ...s, along: s.along + lap }))],
    lap,
  };
}

/** The lines in an Overpass answer that a ride of this kind can have been on. */
export function prepareLines(mode: TransportMode, elements: OverpassElement[]): PreparedLine[] {
  const tagsOf = new Map<string, Record<string, string>>();
  for (const el of elements) {
    if (el.type !== 'relation' && el.tags) tagsOf.set(`${el.type}/${el.id}`, el.tags);
  }
  const wanted = new Set(OSM_ROUTE_TYPES[mode] ?? []);
  return elements
    .filter((el) => el.type === 'relation' && el.tags?.type === 'route' && wanted.has(el.tags.route ?? ''))
    .map((el) => prepareLine(el, tagsOf))
    .filter((line): line is PreparedLine => line !== null);
}

/** How far the ride's ends may be from the stops used. */
export interface Reach {
  start: number;
  end: number;
}
const USUAL_REACH: Reach = { start: SEARCH_RADIUS_METERS, end: SEARCH_RADIUS_METERS };

/** Fits one line to a leg, or says it does not fit (null). */
function fitLine(route: TimelineRoute, line: PreparedLine, reach: Reach): FittedLine | null {
  const { tags, track, stops: onTrack } = line;

  // Board at the stop nearest the start and get off at the one nearest the end, in travel order
  let board: { along: number; gap: number; index: number } | null = null;
  let alight: { along: number; gap: number; index: number } | null = null;
  let bestGap = Infinity;
  for (let i = 0; i < onTrack.length; i++) {
    const gapStart = haversineMeters(route.startCoords, onTrack[i].coords);
    if (gapStart > reach.start) continue;
    for (let j = i + 1; j < onTrack.length; j++) {
      if (onTrack[j].along <= onTrack[i].along) continue;
      const gapEnd = haversineMeters(route.endCoords, onTrack[j].coords);
      if (gapEnd > reach.end) continue;
      if (gapStart + gapEnd < bestGap) {
        bestGap = gapStart + gapEnd;
        board = { along: onTrack[i].along, gap: gapStart, index: i };
        alight = { along: onTrack[j].along, gap: gapEnd, index: j };
      }
    }
  }

  // Lines mapped without stops: use the start and end themselves
  if (!board || !alight) {
    if (onTrack.length >= 2) return null;
    const s = projectOntoTrack(track, route.startCoords);
    const e = projectOntoTrack(track, route.endCoords);
    if (s.offMeters > reach.start || e.offMeters > reach.end || e.along <= s.along) return null;
    board = { along: s.along, gap: s.offMeters, index: -1 };
    alight = { along: e.along, gap: e.offMeters, index: -1 };
  }

  const ridden = sliceTrack(track, board.along, alight.along);
  const riddenTrack = makeTrack(ridden);
  const riddenLength = riddenTrack.along[riddenTrack.along.length - 1];
  const straight = haversineMeters(route.startCoords, route.endCoords);
  const expected = Math.max(straight, route.distanceMeters || 0);
  if (riddenLength > expected * 3 + 1500) return null; // went the long way round: wrong line

  // How closely the GPS trail follows the ridden part
  const trail = route.path.length > 2 ? route.path.slice(1, -1) : [];
  const offTrackMeters =
    trail.length > 0
      ? typicalOffTrack(trail.map((p) => projectOntoTrack(riddenTrack, p).offMeters))
      : (board.gap + alight.gap) / 2;
  if (offTrackMeters > maxOffTrackMeters(route.mode)) return null;

  const riddenStops: TransitStop[] =
    board.index >= 0
      ? onTrack
          .slice(board.index, alight.index + 1)
          .filter((s, i, all) => s.name !== UNNAMED && s.name !== all[i - 1]?.name)
          .map((s) => ({ name: s.name, coords: s.coords }))
      : [];

  return {
    candidate: {
      osmId: line.osmId,
      line: lineLabel(tags),
      color: lineColor(tags),
      operator:
        tags['operator:en'] || tags.operator || tags['network:en'] || tags.network || undefined,
      path: thinOut(ridden, MAX_PATH_POINTS),
      stops: riddenStops,
      offTrackMeters: Math.round(offTrackMeters),
    },
    tags,
    score:
      offTrackMeters +
      doubts(route, tags.route ?? '', board.gap + alight.gap, riddenLength, straight) +
      // On shared track, the line itself is likelier than a service passing through from further away
      Math.min(6, line.wayCount * 0.04) +
      // Nothing says that a line mapped without stops can be boarded here
      (board.index < 0 ? tieMarginMeters(route.mode) * 0.4 : 0),
  };
}

/** Picks the line (or the few lines too close to call) for a leg from Overpass results. */
export function matchTransitLine(route: TimelineRoute, elements: OverpassElement[]): TransitLineMatch {
  return matchPreparedLines(route, prepareLines(route.mode, elements));
}

export function matchPreparedLines(
  route: TimelineRoute,
  lines: PreparedLine[],
  reach = USUAL_REACH
): TransitLineMatch {
  const fitted = lines
    .map((line) => fitLine(route, line, reach))
    .filter((line): line is FittedLine => line !== null);
  fitted.sort((a, b) => a.score - b.score);

  // Variants of one line (short runs, night versions) count once
  const seen = new Set<string>();
  const distinct = fitted.filter(({ candidate }) => {
    if (seen.has(candidate.line)) return false;
    seen.add(candidate.line);
    return true;
  });

  // A line name already known (old Google exports have them, or the user typed one) wins
  const known = route.transitLine?.trim();
  if (known) {
    let same: TransitLineCandidate | undefined;
    let bestFit = 0;
    for (const { candidate, tags } of distinct) {
      const fit = nameFit(known, candidate, tags);
      if (fit > bestFit) {
        bestFit = fit;
        same = candidate;
      }
    }
    return same
      ? { status: 'matched', candidates: [same], chosenOsmId: same.osmId }
      : { status: 'none', candidates: [] };
  }

  if (distinct.length === 0) return { status: 'none', candidates: [] };
  const best = distinct[0];
  const margin = tieMarginMeters(route.mode);
  // Lines on much the same track stay on offer, even when something else makes one the clear winner
  const close = distinct
    .filter(({ candidate }) => candidate.offTrackMeters <= best.candidate.offTrackMeters + margin)
    .slice(0, MAX_CHOICES);
  const clear = close.every((line) => line === best || line.score > best.score + margin);
  const candidates = close.map(({ candidate }) => candidate);
  return clear
    ? { status: 'matched', candidates, chosenOsmId: best.candidate.osmId }
    : { status: 'choose', candidates };
}

/** How near two rides must start and end to be the same trip on another day. */
const SAME_TRIP_METERS = 350;

export function sameTrip(a: TimelineRoute, b: TimelineRoute): boolean {
  const near = (p: LatLng, q: LatLng) => haversineMeters(p, q) <= SAME_TRIP_METERS;
  return (
    a.mode === b.mode &&
    ((near(a.startCoords, b.startCoords) && near(a.endCoords, b.endCoords)) ||
      (near(a.startCoords, b.endCoords) && near(a.endCoords, b.startCoords)))
  );
}

/** A leg waiting for a choice, settled if the user picked one of its lines for the same trip before. */
export function reusePick(route: TimelineRoute, others: TimelineRoute[]): TimelineRoute {
  const match = route.lineMatch;
  if (match?.status !== 'choose') return route;
  for (const other of others) {
    const picked = other.lineMatch;
    if (other.id === route.id || !picked?.pickedByUser || !sameTrip(route, other)) continue;
    const line = picked.candidates.find((c) => c.osmId === picked.chosenOsmId)?.line;
    // The way back is a different OpenStreetMap entry, so go by the line's name
    const same = match.candidates.find((c) => c.line === line);
    if (same) return applyLineCandidate(route, match, same.osmId);
  }
  return route;
}

/** The leg redrawn on a chosen line, remembering how it was so it can be put back. */
export function applyLineCandidate(
  route: TimelineRoute,
  match: TransitLineMatch,
  osmId: number
): TimelineRoute {
  const candidate = match.candidates.find((c) => c.osmId === osmId);
  if (!candidate) return route;
  const original = match.original ?? route.lineMatch?.original ?? {
    path: route.path,
    transitLine: route.transitLine,
    transitColor: route.transitColor,
    transitStops: route.transitStops,
  };
  return {
    ...route,
    path: candidate.path,
    transitLine: original.transitLine?.trim() || candidate.line,
    transitColor: candidate.color ?? original.transitColor,
    transitStops: candidate.stops.length >= 2 ? candidate.stops : original.transitStops,
    lineMatch: { ...match, status: 'matched', chosenOsmId: osmId, original },
  };
}

/** Records a lookup's result on a leg: applied straight away when there is one clear line. */
export function recordLineMatch(route: TimelineRoute, match: TransitLineMatch): TimelineRoute {
  const base = restoreOriginalLine(route);
  if (match.status === 'matched' && match.chosenOsmId !== undefined) {
    return applyLineCandidate({ ...base, lineMatch: undefined }, match, match.chosenOsmId);
  }
  return { ...base, lineMatch: match };
}

/** Puts a leg back the way the Timeline had it, and stops it being looked up again. */
export function restoreOriginalLine(route: TimelineRoute): TimelineRoute {
  const match = route.lineMatch;
  if (!match?.original) return route;
  return {
    ...route,
    ...match.original,
    lineMatch: {
      ...match,
      status: match.candidates.length > 0 ? 'choose' : 'none',
      chosenOsmId: undefined,
      pickedByUser: undefined,
      original: undefined,
    },
  };
}

/** Public transport legs that have not been looked up yet. */
export function needsLineLookup(route: TimelineRoute): boolean {
  return Boolean(OSM_ROUTE_TYPES[route.mode]) && !route.lineMatch;
}
