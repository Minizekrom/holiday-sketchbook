import type { HolidayTrip, TimelineRoute, TransitLineMatch } from '../types/sketchbook';
import {
  matchTransitLine,
  needsLineLookup,
  OSM_ROUTE_TYPES,
  restoreOriginalLine,
  searchRadiusMeters,
  type OverpassElement,
} from './transitMatcher';

/**
 * Asks OpenStreetMap's Overpass service which public transport lines stop near both ends of a
 * leg. Only the two end points (rounded to about 10 m) are sent; nothing else leaves the browser.
 */

const OVERPASS_SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

/** The server that answered last, tried first next time. */
let preferredServer = 0;

/** Overpass asks for no more than about one query a second from one user. */
const SPACING_MS = 1200;
const RETRY_AFTER_MS = 5000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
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

const round = (n: number) => n.toFixed(4);

const RAIL_MODES = new Set(['TRAIN', 'SUBWAY', 'TRAM']);

/**
 * Stops, platforms and stations near a point, as an Overpass set. For rail, also the tracks
 * themselves, because some railways are mapped without their stations listed on the line.
 */
function stopsNear(lat: number, lng: number, radius: number, setName: string, rail: boolean): string {
  const around = `(around:${radius},${round(lat)},${round(lng)})`;
  const tracks = rail
    ? `\n  way(around:150,${round(lat)},${round(lng)})[railway~"^(rail|subway|light_rail|monorail|tram|narrow_gauge)$"];`
    : '';
  return `(
  node${around}[public_transport];
  way${around}[public_transport=platform];
  node${around}[highway=bus_stop];
  node${around}[railway~"^(stop|station|halt|tram_stop)$"];
  node${around}[amenity=ferry_terminal];${tracks}
)->.${setName};`;
}

/** The area the ride can be in, with room for lines that swing wide. Only line shapes inside it are sent back. */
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
  return [south - padLat, west - padLng, north + padLat, east + padLng].map(round).join(',');
}

export function buildOverpassQuery(route: TimelineRoute): string | null {
  const types = OSM_ROUTE_TYPES[route.mode];
  if (!types) return null;
  const r = searchRadiusMeters(route.mode);
  const rail = RAIL_MODES.has(route.mode);
  return `[out:json][timeout:25];
${stopsNear(route.startCoords.lat, route.startCoords.lng, r, 'a', rail)}
${stopsNear(route.endCoords.lat, route.endCoords.lng, r, 'b', rail)}
(rel(bn.a);rel(bw.a);)->.ra;
(rel(bn.b);rel(bw.b);)->.rb;
rel.ra.rb[type=route][route~"^(${types.join('|')})$"]->.lines;
.lines out geom(${rideArea(route)});
node(r.lines);
out tags;
way(r.lines:"platform");
out tags;`;
}

async function runQuery(query: string, signal?: AbortSignal): Promise<OverpassElement[]> {
  let lastError: unknown;
  const order = [
    OVERPASS_SERVERS[preferredServer],
    ...OVERPASS_SERVERS.filter((_, i) => i !== preferredServer),
  ];
  for (const server of order) {
    try {
      const res = await fetch(server, {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        signal,
      });
      if (res.ok) {
        const data = (await res.json()) as { elements?: OverpassElement[] };
        preferredServer = OVERPASS_SERVERS.indexOf(server);
        return data.elements ?? [];
      }
      lastError = new Error(`Overpass answered ${res.status}`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastError = err;
    }
  }
  throw lastError;
}

/** Looks up one leg: which lines fit it (nothing is changed on the leg). */
export async function lookUpLine(current: TimelineRoute, signal?: AbortSignal): Promise<TransitLineMatch> {
  // Judge the ride as the Timeline recorded it, not as redrawn on an earlier pick
  const route = restoreOriginalLine(current);
  const query = buildOverpassQuery(route);
  if (!query) return { status: 'none', candidates: [] };
  const elements = await runQuery(query, signal);
  return matchTransitLine(route, elements);
}

export interface LegRef {
  dayIndex: number;
  routeId: string;
}

/** Public transport legs in a trip that have not been looked up yet. */
export function legsNeedingLookup(trip: HolidayTrip): LegRef[] {
  const legs: LegRef[] = [];
  trip.days.forEach((day, dayIndex) => {
    for (const e of day.entries) {
      if (e.kind === 'route' && needsLineLookup(e.route)) legs.push({ dayIndex, routeId: e.route.id });
    }
  });
  return legs;
}

/**
 * Looks up every leg in turn, politely spaced. `getRoute` reads the leg as it is now (the user may
 * have edited it meanwhile) and `onResult` hands back each result to be saved straight away.
 */
export async function lookUpLines(
  legs: LegRef[],
  getRoute: (leg: LegRef) => TimelineRoute | undefined,
  onResult: (leg: LegRef, match: TransitLineMatch) => void,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
  /** Look up again even legs already looked up */
  force = false
): Promise<{ failed: number }> {
  let failed = 0;
  let failedInARow = 0;
  for (let i = 0; i < legs.length; i++) {
    // Every server busy twice running: stop rather than spend minutes failing
    if (failedInARow >= 2) {
      failed += legs.length - i;
      onProgress?.(legs.length, legs.length);
      break;
    }
    if (signal?.aborted) break;
    if (i > 0) await sleep(SPACING_MS, signal).catch(() => undefined);
    if (signal?.aborted) break;
    const route = getRoute(legs[i]);
    if (route && (force || needsLineLookup(route))) {
      try {
        let match: TransitLineMatch;
        try {
          match = await lookUpLine(route, signal);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          // The public servers are often busy for a moment: wait, then try once more
          await sleep(RETRY_AFTER_MS, signal);
          match = await lookUpLine(route, signal);
        }
        onResult(legs[i], match);
        failedInARow = 0;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') break;
        failed++;
        failedInARow++;
      }
    }
    onProgress?.(i + 1, legs.length);
  }
  return { failed };
}
