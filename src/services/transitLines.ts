import type { DayEntry, HolidayTrip, LatLng, TimelineRoute, TransitLineMatch } from '../types/sketchbook';
import { haversineMeters } from '../utils/geo';
import {
  canHaveChanges,
  findChanges,
  middlePoints,
  needsChangeLookup,
  surroundingsOf,
  type Surroundings,
} from './changeOfLine';
import {
  matchTransitLine,
  needsLineLookup,
  OSM_ROUTE_TYPES,
  prepareLines,
  restoreOriginalLine,
  SEARCH_RADIUS_METERS,
  type OverpassElement,
} from './transitMatcher';

/**
 * Asks OpenStreetMap's Overpass service which public transport lines stop near both ends of each
 * leg. Only the two end points (rounded to about 100 m) and a rough box around the ride are sent, and
 * for a ride with two changes one or two points from the middle, rounded the same. The servers spend most of the time queueing, so several legs
 * share one question.
 */

const OVERPASS_SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

/** The server that answered last, tried first next time. */
let preferredServer = OVERPASS_SERVERS[0];
/** Servers that answered with something other than map data; not asked again until a reload. */
const brokenServers = new Set<string>();

/** Overpass asks for no more than about one query a second from one user. */
const SPACING_MS = 1200;
const RETRY_AFTER_MS = 5000;
/** A server silent for this long gets a second one asked alongside it. */
const SECOND_SERVER_AFTER_MS = 15_000;
const GIVE_UP_AFTER_MS = 75_000;

const MAX_LEGS_PER_QUESTION = 5;
/** Long rides bring back a lot of track, so they are asked about on their own. */
const LONG_RIDE_METERS = 50_000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

const RAIL_MODES = new Set(['TRAIN', 'SUBWAY', 'TRAM']);

/** Rounding moves a point by up to this much, so the search reaches that much further. */
const ROUNDING_METERS = 80;

/**
 * Stops, platforms and stations near a point, as an Overpass set. For rail, also the tracks
 * themselves, because some railways are mapped without their stations listed on the line.
 */
function stopsNear(point: string, setName: string, rail: boolean): string {
  const around = `(around:${SEARCH_RADIUS_METERS + ROUNDING_METERS},${point})`;
  const tracks = rail
    ? `\n  way(around:${150 + ROUNDING_METERS},${point})[railway~"^(rail|subway|light_rail|monorail|tram|narrow_gauge)$"];`
    : '';
  return `(
  node${around}[public_transport];
  way${around}[public_transport=platform];
  node${around}[highway=bus_stop];
  node${around}[railway~"^(stop|station|halt|tram_stop)$"];
  node${around}[amenity=ferry_terminal];${tracks}
)->.${setName};`;
}

/**
 * The area the ride can be in, with room for lines that swing wide. Only line shapes inside it are
 * sent back. Its edges are rounded outwards, so repeat rides ask for the same area.
 */
function rideArea(route: TimelineRoute): string {
  const pts = [route.startCoords, route.endCoords, ...route.path];
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  const west = Math.min(...lngs);
  const east = Math.max(...lngs);
  const padLat = 0.02 + (north - south) * 0.3;
  const padLng = 0.02 + (east - west) * 0.3;
  const down = (n: number) => (Math.floor(n * 50) / 50).toFixed(2);
  const up = (n: number) => (Math.ceil(n * 50) / 50).toFixed(2);
  return [down(south - padLat), down(west - padLng), up(north + padLat), up(east + padLng)].join(',');
}

const roundedPoint = (p: LatLng) => `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`;

/**
 * The part of a question about one leg, or null when it is not a public transport leg. The same
 * for both directions, so the ride back can use the answer for the ride there.
 */
export function legQuery(route: TimelineRoute): string | null {
  const types = OSM_ROUTE_TYPES[route.mode];
  if (!types) return null;
  const rail = RAIL_MODES.has(route.mode);
  const [a, b] = [roundedPoint(route.startCoords), roundedPoint(route.endCoords)].sort();
  return `${stopsNear(a, 'a', rail)}
${stopsNear(b, 'b', rail)}
(rel(bn.a);rel(bw.a);)->.ra;
(rel(bn.b);rel(bw.b);)->.rb;
rel.ra.rb[type=route][route~"^(${types.join('|')})$"]->.lines;
.lines out geom(${rideArea(route)});
node(r.lines);
out tags;
way(r.lines:"platform");
out tags;
.lines out count;`;
}

/** What to send back about the lines found: their shapes and stop names, inside the ride's area. */
function linesInArea(area: string): string {
  return `.lines out geom(${area});
node(r.lines)(${area});
out tags;
way(r.lines:"platform")(${area});
out tags;
.lines out count;`;
}

/** Asks for the lines at either end of a ride, for when no line stops at both. */
export function changeQuery(route: TimelineRoute): string {
  const types = OSM_ROUTE_TYPES[route.mode]!;
  const rail = RAIL_MODES.has(route.mode);
  const [a, b] = [roundedPoint(route.startCoords), roundedPoint(route.endCoords)].sort();
  return `${stopsNear(a, 'a', rail)}
${stopsNear(b, 'b', rail)}
(rel(bn.a);rel(bw.a);rel(bn.b);rel(bw.b);)->.near;
rel.near[type=route][route~"^(${types.join('|')})$"]->.lines;
${linesInArea(rideArea(route))}`;
}

/** Asks for the lines passing points in the middle of a ride. */
export function middleQuery(route: TimelineRoute, points: LatLng[]): string {
  const types = OSM_ROUTE_TYPES[route.mode]!;
  const ways = [...new Set(points.map(roundedPoint))].map((p) =>
    RAIL_MODES.has(route.mode)
      ? `way(around:${260 + ROUNDING_METERS},${p})[railway~"^(rail|subway|light_rail|monorail|tram|narrow_gauge)$"];`
      : `way(around:${120 + ROUNDING_METERS},${p})[highway];`
  );
  return `(${ways.join('')})->.tracks;
rel(bw.tracks)[type=route][route~"^(${types.join('|')})$"]->.lines;
${linesInArea(rideArea(route))}`;
}

export function buildQuestion(parts: string[]): string {
  return `[out:json][timeout:${20 + parts.length * 10}];\n${parts.join('\n')}`;
}

type AnswerElement = OverpassElement | { type: 'count' };

/** Each part of a question ends with a count, which marks where the next leg's lines start. */
export function splitAnswer(elements: AnswerElement[], parts: number): OverpassElement[][] {
  const answers: OverpassElement[][] = [];
  let current: OverpassElement[] = [];
  for (const el of elements) {
    if (el.type === 'count') {
      answers.push(current);
      current = [];
    } else {
      current.push(el);
    }
  }
  if (answers.length !== parts) throw new Error('Overpass sent back an incomplete answer');
  return answers;
}

async function askServer(server: string, question: string, signal: AbortSignal): Promise<AnswerElement[]> {
  const res = await fetch(server, {
    method: 'POST',
    body: new URLSearchParams({ data: question }),
    signal,
  });
  if (!res.ok) throw new Error(`Overpass answered ${res.status}`);
  const text = await res.text();
  let data: { elements?: AnswerElement[]; remark?: string };
  try {
    data = JSON.parse(text) as typeof data;
  } catch {
    brokenServers.add(server);
    throw new Error('Overpass did not answer with map data');
  }
  // It reports running out of time or memory this way, with an answer that looks complete
  if (data.remark && /error/i.test(data.remark)) throw new Error(data.remark);
  return data.elements ?? [];
}

/** The first good answer. The next server is asked when one fails, or is silent for a while. */
function runQuestion(question: string, signal?: AbortSignal): Promise<AnswerElement[]> {
  const working = OVERPASS_SERVERS.filter((s) => !brokenServers.has(s));
  const servers = working.length > 0 ? working : OVERPASS_SERVERS;
  const queue = [...servers].sort((a, b) => Number(b === preferredServer) - Number(a === preferredServer));

  return new Promise((resolve, reject) => {
    const asked: AbortController[] = [];
    let waitingFor = 0;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    const finish = (done: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(silence);
      signal?.removeEventListener('abort', onAbort);
      done();
      for (const c of asked) c.abort();
    };
    const onAbort = () => finish(() => reject(new DOMException('Aborted', 'AbortError')));

    const askNext = () => {
      clearTimeout(silence);
      const server = queue.shift();
      if (!server) return;
      const controller = new AbortController();
      asked.push(controller);
      const giveUp = setTimeout(() => controller.abort(), GIVE_UP_AFTER_MS);
      waitingFor++;
      askServer(server, question, controller.signal)
        .then(
          (elements) =>
            finish(() => {
              preferredServer = server;
              resolve(elements);
            }),
          (err: unknown) => {
            waitingFor--;
            if (settled) return;
            if (queue.length > 0) askNext();
            // Giving up on a silent server also looks like an abort, but the user did not stop it
            else if (waitingFor === 0) {
              finish(() => reject(isAbort(err) ? new Error('Overpass did not answer in time') : err));
            }
          }
        )
        .finally(() => clearTimeout(giveUp));
      // Never more than two at once, to stay polite
      if (waitingFor < 2) silence = setTimeout(askNext, SECOND_SERVER_AFTER_MS);
    };

    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    askNext();
  });
}

/** Answers already fetched since the page was opened, by the part of the question they answer. */
const answers = new Map<string, OverpassElement[]>();
const MAX_REMEMBERED_ANSWERS = 40;

function remember(part: string, elements: OverpassElement[]) {
  answers.set(part, elements);
  if (answers.size > MAX_REMEMBERED_ANSWERS) {
    for (const oldest of answers.keys()) {
      answers.delete(oldest);
      break;
    }
  }
}

export interface LegRef {
  dayIndex: number;
  routeId: string;
}

function legsWhere(
  trip: HolidayTrip,
  wanted: (route: TimelineRoute, entries: DayEntry[]) => boolean
): LegRef[] {
  const legs: LegRef[] = [];
  trip.days.forEach((day, dayIndex) => {
    for (const e of day.entries) {
      if (e.kind === 'route' && wanted(e.route, day.entries)) legs.push({ dayIndex, routeId: e.route.id });
    }
  });
  return legs;
}

/** Public transport legs in a trip that have not been looked up yet. */
export const legsNeedingLookup = (trip: HolidayTrip) => legsWhere(trip, (route) => needsLineLookup(route));

/** Rides that no single line explains, so they may have had a change of line. */
export const ridesNeedingChanges = (trip: HolidayTrip) =>
  legsWhere(trip, (route, entries) => needsChangeLookup(route, surroundingsOf(entries, route.id)));

/** Legs that ask exactly the same thing. */
interface Ask {
  part: string;
  legs: LegRef[];
}

/**
 * Looks up legs a few at a time, politely spaced. `getRoute` reads the leg as it is now (the user
 * may have edited it meanwhile) and `onResult` hands back each result to be saved straight away.
 */
export async function lookUpLines<T extends LegRef>(
  legs: T[],
  getRoute: (leg: T) => TimelineRoute | undefined,
  onResult: (leg: T, match: TransitLineMatch) => void,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
  /** Look up again even legs already looked up */
  force = false
): Promise<{ failed: number }> {
  let done = 0;
  let failed = 0;
  const progress = (count: number) => {
    done += count;
    onProgress?.(done, legs.length);
  };

  // Judge each ride as the Timeline recorded it, not as redrawn on an earlier pick
  const current = (leg: T) => {
    const route = getRoute(leg);
    return route && (force || needsLineLookup(route)) ? restoreOriginalLine(route) : undefined;
  };
  const answer = (ask: Ask, elements: OverpassElement[]) => {
    for (const leg of ask.legs as T[]) {
      const route = current(leg);
      if (route) onResult(leg, matchTransitLine(route, elements));
    }
    progress(ask.legs.length);
  };

  const asks = new Map<string, Ask>();
  const batches: Ask[][] = [];
  let open: Ask[] = [];
  for (const leg of legs) {
    const route = current(leg);
    const part = route && legQuery(route);
    if (!route || !part) {
      if (route) onResult(leg, { status: 'none', candidates: [] });
      progress(1);
      continue;
    }
    const same = asks.get(part);
    if (same) {
      same.legs.push(leg);
      continue;
    }
    const ask: Ask = { part, legs: [leg] };
    asks.set(part, ask);
    if (haversineMeters(route.startCoords, route.endCoords) > LONG_RIDE_METERS) {
      batches.push([ask]);
      continue;
    }
    if (open.length === 0) batches.push(open);
    open.push(ask);
    if (open.length === MAX_LEGS_PER_QUESTION) open = [];
  }

  let failedInARow = 0;
  let asked = false;
  while (batches.length > 0) {
    if (signal?.aborted) break;
    const batch = batches.shift()!;
    const known = force ? [] : batch.filter((ask) => answers.has(ask.part));
    for (const ask of known) answer(ask, answers.get(ask.part)!);
    const unknown = batch.filter((ask) => !known.includes(ask));
    if (unknown.length === 0) continue;

    // Every server busy again and again: stop rather than spend minutes failing
    if (failedInARow >= 3) {
      const count = unknown.reduce((n, ask) => n + ask.legs.length, 0);
      failed += count;
      progress(count);
      continue;
    }

    try {
      if (asked) await sleep(failedInARow > 0 ? RETRY_AFTER_MS : SPACING_MS, signal);
      asked = true;
      const parts = unknown.map((ask) => ask.part);
      const elements = splitAnswer(await runQuestion(buildQuestion(parts), signal), parts.length);
      failedInARow = 0;
      unknown.forEach((ask, i) => {
        remember(ask.part, elements[i]);
        answer(ask, elements[i]);
      });
    } catch (err) {
      if (isAbort(err)) break;
      failedInARow++;
      // The question may have been too big, so try it in halves. A single ride goes to the back,
      // so one that never works does not hold up the rest
      const half = Math.ceil(unknown.length / 2);
      if (unknown.length > 1) batches.unshift(unknown.slice(0, half), unknown.slice(half));
      else batches.push(unknown);
    }
  }
  return { failed };
}

/** Questions about changes that went unanswered since the page was opened. */
const unanswered = new Set<string>();

export interface RideNow {
  route: TimelineRoute;
  around: Surroundings;
}

/**
 * Looks for changes of line in rides that no single line explains. These answers are big, because they
 * hold every line at both ends, so each ride is its own question and nothing is remembered.
 */
export async function lookUpChanges<T extends LegRef>(
  rides: T[],
  getRide: (ride: T) => RideNow | undefined,
  onResult: (ride: T, match: TransitLineMatch) => void,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
  /** The user says these rides had a change, whatever fits them */
  asked = false
): Promise<{ failed: number }> {
  const current = (ride: T) => {
    const now = getRide(ride);
    if (!now) return undefined;
    return (asked ? canHaveChanges(now.route) : needsChangeLookup(now.route, now.around)) ? now : undefined;
  };

  let isFirst = true;
  let failedInARow = 0;
  const ask = async (part: string) => {
    if (!isFirst) await sleep(failedInARow > 0 ? RETRY_AFTER_MS : SPACING_MS, signal);
    isFirst = false;
    // Big answers take the server longer than the usual time for one ride
    const question = buildQuestion([part]).replace(/timeout:\d+/, 'timeout:60');
    return splitAnswer(await runQuestion(question, signal), 1)[0];
  };

  // The same trip on other days, or the way back, has the same answer
  const questions = new Map<string, T[]>();
  for (const ride of rides) {
    const now = current(ride);
    const part = now ? changeQuery(restoreOriginalLine(now.route)) : '';
    questions.set(part, [...(questions.get(part) ?? []), ride]);
  }

  let done = questions.get('')?.length ?? 0;
  let failed = 0;
  questions.delete('');
  // Ones that failed before go last, so they do not hold up the rest every time
  const inOrder = [...questions].sort(([a], [b]) => Number(unanswered.has(a)) - Number(unanswered.has(b)));
  for (const [part, same] of inOrder) {
    if (signal?.aborted) break;
    let left = same;
    if (failedInARow < 3) {
      try {
        const atEnds = await ask(part);
        failedInARow = 0;
        for (const ride of same) {
          const before = current(ride);
          if (before) {
            const { route, around } = before;
            let lines = prepareLines(route.mode, atEnds);
            let changes: 1 | 2 = 1;
            let match = findChanges(route, lines, changes, around, asked);
            // A single line that fits most of the ride leaves too little for two changes
            const fitsOneLine = (route.lineMatch?.candidates.length ?? 0) > 0;
            const middle =
              match.status === 'none' && (asked || !fitsOneLine) ? middlePoints(route, lines) : [];
            if (middle.length > 0) {
              const known = new Set(lines.map((line) => line.osmId));
              const between = prepareLines(route.mode, await ask(middleQuery(restoreOriginalLine(route), middle)));
              lines = [...lines, ...between.filter((line) => !known.has(line.osmId))];
              changes = 2;
              match = findChanges(route, lines, changes, around, asked);
              failedInARow = 0;
            }
            // The user may have named or settled the ride while the server was busy
            const now = current(ride);
            if (now && now.route !== route) match = findChanges(now.route, lines, changes, now.around, asked);
            if (now) onResult(ride, match);
          }
          left = left.slice(1);
          onProgress?.(++done, rides.length);
        }
        unanswered.delete(part);
      } catch (err) {
        if (isAbort(err)) break;
        failedInARow++;
        unanswered.add(part);
      }
    }
    if (left.length > 0) {
      failed += left.length;
      done += left.length;
      onProgress?.(done, rides.length);
    }
  }
  return { failed };
}
