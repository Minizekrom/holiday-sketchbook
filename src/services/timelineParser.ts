import type {
  LatLng,
  ParsedTimelineData,
  TimelineRoute,
  TimelineStop,
  TransitStop,
  TransportMode,
  UtcOffset,
} from '../types/sketchbook';
import { collectOffsets, toHolidayTime } from './holidayTime';

/**
 * Normalizes Google Maps activity / transport strings across Timeline.json
 * and Google Takeout Semantic Location History into a clean TransportMode.
 */
export function normalizeTransportMode(raw?: string): TransportMode {
  if (!raw) return 'OTHER';
  const v = raw.toUpperCase().trim();

  if (
    v.includes('SUBWAY') ||
    v.includes('METRO') ||
    v.includes('UNDERGROUND')
  ) {
    return 'SUBWAY';
  }
  if (
    v.includes('TRAM') ||
    v.includes('LIGHT_RAIL') ||
    v.includes('STREETCAR') ||
    v.includes('CABLECAR') ||
    v.includes('FUNICULAR') ||
    v.includes('GONDOLA')
  ) {
    return 'TRAM';
  }
  if (
    v.includes('TRAIN') ||
    v.includes('RAIL') ||
    v.includes('SHINKANSEN')
  ) {
    return 'TRAIN';
  }
  if (v.includes('BUS') || v.includes('COACH')) {
    return 'BUS';
  }
  if (
    v.includes('FERRY') ||
    v.includes('BOAT') ||
    v.includes('SAIL') ||
    v.includes('KAYAK') ||
    v.includes('SHIP')
  ) {
    return 'FERRY';
  }
  if (v.includes('FLY') || v.includes('AIRPLANE') || v.includes('FLIGHT')) {
    return 'FLYING';
  }
  if (v.includes('CYCL') || v.includes('BICYCL') || v.includes('BIKE')) {
    return 'CYCLING';
  }
  if (
    v.includes('WALK') ||
    v.includes('ON_FOOT') ||
    v.includes('RUNNING') ||
    v.includes('HIKING') ||
    v.includes('JOGGING')
  ) {
    return 'WALKING';
  }
  if (
    v.includes('PASSENGER_VEHICLE') ||
    v.includes('IN_VEHICLE') ||
    v.includes('DRIV') ||
    v.includes('CAR') ||
    v.includes('TAXI') ||
    v.includes('MOTORCYCL') ||
    v.includes('RIDESHARE')
  ) {
    return 'CAR';
  }
  return 'OTHER';
}

/**
 * Parses coordinates from any Google Maps Timeline representation:
 * - "35.6894875°, 139.6917064°"
 * - "35.6894875, 139.6917064"
 * - "geo:35.6894875,139.6917064"
 * - { latitudeE7, longitudeE7 } / { latE7, lngE7 }
 * - { lat, lng } / { latitude, longitude }
 */
export function parseCoords(input: unknown): LatLng | null {
  if (!input) return null;

  if (typeof input === 'string') {
    const cleaned = input.replace(/^geo:/i, '').replace(/°/g, '').trim();
    const parts = cleaned.split(',').map((p) => Number(p.trim()));
    if (
      parts.length >= 2 &&
      Number.isFinite(parts[0]) &&
      Number.isFinite(parts[1]) &&
      Math.abs(parts[0]) <= 90 &&
      Math.abs(parts[1]) <= 180 &&
      !(parts[0] === 0 && parts[1] === 0)
    ) {
      return { lat: parts[0], lng: parts[1] };
    }
    return null;
  }

  if (typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    if (typeof obj.latLng === 'string' || typeof obj.latLng === 'object') {
      const nested = parseCoords(obj.latLng);
      if (nested) return nested;
    }
    if (typeof obj.placeLocation === 'string' || typeof obj.placeLocation === 'object') {
      const nested = parseCoords(obj.placeLocation);
      if (nested) return nested;
    }
    if (typeof obj.latitudeE7 === 'number' && typeof obj.longitudeE7 === 'number') {
      const lat = obj.latitudeE7 / 1e7;
      const lng = obj.longitudeE7 / 1e7;
      if (lat !== 0 || lng !== 0) return { lat, lng };
    }
    if (typeof obj.latE7 === 'number' && typeof obj.lngE7 === 'number') {
      const lat = obj.latE7 / 1e7;
      const lng = obj.lngE7 / 1e7;
      if (lat !== 0 || lng !== 0) return { lat, lng };
    }
    if (typeof obj.lat === 'number' && typeof obj.lng === 'number') {
      if (obj.lat !== 0 || obj.lng !== 0) return { lat: obj.lat, lng: obj.lng };
    }
    if (typeof obj.latitude === 'number' && typeof obj.longitude === 'number') {
      if (obj.latitude !== 0 || obj.longitude !== 0) {
        return { lat: obj.latitude, lng: obj.longitude };
      }
    }
  }

  return null;
}

function parseTimestamp(val: unknown): string | null {
  if (typeof val === 'string' && val.trim().length > 0) {
    // Handle numeric millisecond strings like "1697241600000"
    if (/^\d{10,13}$/.test(val.trim())) {
      const num = Number(val.trim());
      const ms = val.trim().length === 10 ? num * 1000 : num;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val < 1e12 ? val * 1000 : val;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function durationMinutesBetween(startIso: string, endIso: string): number {
  const s = new Date(startIso).getTime();
  const e = new Date(endIso).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return 0;
  return Math.round((e - s) / 60000);
}

export function toLocalDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatSemanticFallbackName(semanticType: string | undefined, coords: LatLng): string {
  if (semanticType) {
    const cleaned = semanticType
      .replace(/^TYPE_/i, '')
      .replace(/^INFERRED_/i, '')
      .replace(/_/g, ' ')
      .toLowerCase();
    if (cleaned && cleaned !== 'unknown' && cleaned !== 'searched address') {
      const titled = cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
      return `${titled} (${coords.lat.toFixed(4)}°, ${coords.lng.toFixed(4)}°)`;
    }
  }
  return `Pinned Stop (${coords.lat.toFixed(4)}°, ${coords.lng.toFixed(4)}°)`;
}

function makeId(prefix: string, seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return `${prefix}-${Math.abs(hash).toString(36)}`;
}

// ---------------------------------------------------------------------------
// Format A: Modern On-Device Android / iOS Export (Timeline.json)
// ---------------------------------------------------------------------------
function parseSemanticSegments(
  segments: unknown[],
  stops: TimelineStop[],
  routes: TimelineRoute[],
  pathPoints: Array<{ lat: number; lng: number; time: string }>
): void {
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i] as Record<string, unknown> | null;
    if (!seg || typeof seg !== 'object') continue;

    const startTime = parseTimestamp(seg.startTime);
    const endTime = parseTimestamp(seg.endTime) ?? startTime;

    // 1. Timeline Path breadcrumbs (route geometry)
    if (Array.isArray(seg.timelinePath)) {
      for (const pt of seg.timelinePath as Array<Record<string, unknown>>) {
        const coords = parseCoords(pt?.point ?? pt);
        // iPhone exports give minutes since the segment started instead of a time
        const offsetMin = Number(pt?.durationMinutesOffsetFromStartTime ?? NaN);
        const time =
          parseTimestamp(pt?.time) ??
          (startTime && Number.isFinite(offsetMin)
            ? new Date(new Date(startTime).getTime() + offsetMin * 60_000).toISOString()
            : null);
        if (coords && time) {
          pathPoints.push({ lat: coords.lat, lng: coords.lng, time });
        }
      }
    }

    // 2. Visit (Stop)
    if (seg.visit && typeof seg.visit === 'object' && startTime && endTime) {
      const visit = seg.visit as Record<string, unknown>;
      const top = (visit.topCandidate ?? {}) as Record<string, unknown>;
      const coords = parseCoords(top.placeLocation ?? visit.placeLocation ?? top);
      if (coords) {
        const rawName =
          typeof top.name === 'string' && top.name.trim()
            ? top.name.trim()
            : typeof visit.name === 'string' && visit.name.trim()
              ? visit.name.trim()
              : undefined;
        const semanticType =
          typeof top.semanticType === 'string' ? top.semanticType : undefined;
        const rawPlaceId = top.placeId ?? top.placeID;
        const placeId = typeof rawPlaceId === 'string' ? rawPlaceId : undefined;

        stops.push({
          id: makeId('stop', `${startTime}-${coords.lat.toFixed(5)}-${coords.lng.toFixed(5)}-${i}`),
          name: rawName ?? formatSemanticFallbackName(semanticType, coords),
          placeId,
          semanticType,
          coords,
          startTime,
          endTime,
          durationMinutes: durationMinutesBetween(startTime, endTime),
          photoIds: [],
          isUnnamed: !rawName,
        });
      }
    }

    // 3. Activity (Route / Transit leg)
    if (seg.activity && typeof seg.activity === 'object' && startTime && endTime) {
      const act = seg.activity as Record<string, unknown>;
      const startCoords = parseCoords(act.start);
      const endCoords = parseCoords(act.end);
      if (startCoords && endCoords) {
        const top = (act.topCandidate ?? {}) as Record<string, unknown>;
        const rawType = typeof top.type === 'string' ? top.type : undefined;
        const distanceMeters =
          typeof act.distanceMeters === 'number'
            ? act.distanceMeters
            : typeof act.distanceMeters === 'string'
              ? Number(act.distanceMeters) || 0
              : 0;

        routes.push({
          id: makeId('route', `${startTime}-${endTime}-${i}`),
          mode: normalizeTransportMode(rawType),
          rawActivityType: rawType,
          startTime,
          endTime,
          durationMinutes: durationMinutesBetween(startTime, endTime),
          distanceMeters,
          startCoords,
          endCoords,
          path: [startCoords, endCoords],
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Format B: Google Takeout Semantic Location History (timelineObjects)
// ---------------------------------------------------------------------------
function parseTimelineObjects(
  objects: unknown[],
  stops: TimelineStop[],
  routes: TimelineRoute[]
): void {
  for (let i = 0; i < objects.length; i++) {
    const item = objects[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;

    // 1. Place Visit
    if (item.placeVisit && typeof item.placeVisit === 'object') {
      const pv = item.placeVisit as Record<string, unknown>;
      const loc = (pv.location ?? {}) as Record<string, unknown>;
      const dur = (pv.duration ?? {}) as Record<string, unknown>;
      const coords = parseCoords(loc);
      const startTime = parseTimestamp(dur.startTimestamp ?? dur.startTimestampMs);
      const endTime = parseTimestamp(dur.endTimestamp ?? dur.endTimestampMs) ?? startTime;

      if (coords && startTime && endTime) {
        const rawName =
          typeof loc.name === 'string' && loc.name.trim() ? loc.name.trim() : undefined;
        const address =
          typeof loc.address === 'string' && loc.address.trim()
            ? loc.address.replace(/\n/g, ', ').trim()
            : undefined;
        const placeId = typeof loc.placeId === 'string' ? loc.placeId : undefined;
        const semanticType =
          typeof loc.semanticType === 'string' ? loc.semanticType : undefined;

        stops.push({
          id: makeId('stop', `${startTime}-${coords.lat.toFixed(5)}-${coords.lng.toFixed(5)}-${i}`),
          name: rawName ?? address ?? formatSemanticFallbackName(semanticType, coords),
          address,
          placeId,
          semanticType,
          coords,
          startTime,
          endTime,
          durationMinutes: durationMinutesBetween(startTime, endTime),
          photoIds: [],
          isUnnamed: !rawName,
        });
      }
    }

    // 2. Activity Segment (with waypointPath / simplifiedRawPath / transitPath)
    if (item.activitySegment && typeof item.activitySegment === 'object') {
      const seg = item.activitySegment as Record<string, unknown>;
      const dur = (seg.duration ?? {}) as Record<string, unknown>;
      const startTime = parseTimestamp(dur.startTimestamp ?? dur.startTimestampMs);
      const endTime = parseTimestamp(dur.endTimestamp ?? dur.endTimestampMs) ?? startTime;
      const startCoords = parseCoords(seg.startLocation);
      const endCoords = parseCoords(seg.endLocation);

      if (startTime && endTime && startCoords && endCoords) {
        const rawType =
          typeof seg.activityType === 'string'
            ? seg.activityType
            : Array.isArray(seg.activities) && seg.activities[0]
              ? String((seg.activities[0] as Record<string, unknown>).activityType ?? '')
              : undefined;

        const path: LatLng[] = [];

        // Prefer transitPath stops if present, then waypointPath, then simplifiedRawPath
        const wpObj = seg.waypointPath as Record<string, unknown> | undefined;
        if (wpObj && Array.isArray(wpObj.waypoints)) {
          for (const wp of wpObj.waypoints) {
            const c = parseCoords(wp);
            if (c) path.push(c);
          }
        }

        const rawPathObj = seg.simplifiedRawPath as Record<string, unknown> | undefined;
        if (path.length < 2 && rawPathObj && Array.isArray(rawPathObj.points)) {
          for (const pt of rawPathObj.points) {
            const c = parseCoords(pt);
            if (c) path.push(c);
          }
        }

        let transitLine: string | undefined;
        let transitColor: string | undefined;
        let transitStops: TransitStop[] | undefined;

        const tp = seg.transitPath as Record<string, unknown> | undefined;
        if (tp && typeof tp === 'object') {
          if (typeof tp.name === 'string' && tp.name.trim()) {
            transitLine = tp.name.trim();
          }
          if (typeof tp.hexRgbColor === 'string' && tp.hexRgbColor.trim()) {
            transitColor = tp.hexRgbColor.startsWith('#')
              ? tp.hexRgbColor
              : `#${tp.hexRgbColor}`;
          }
          if (Array.isArray(tp.transitStops) && tp.transitStops.length > 0) {
            transitStops = [];
            for (const ts of tp.transitStops as Array<Record<string, unknown>>) {
              const name =
                typeof ts.name === 'string' && ts.name.trim()
                  ? ts.name.trim()
                  : 'Transit Stop';
              const coords = parseCoords(ts) ?? undefined;
              transitStops.push({ name, coords });
              if (path.length < 2 && coords) {
                path.push(coords);
              }
            }
          }
        }

        if (path.length < 2) {
          path.length = 0;
          path.push(startCoords, endCoords);
        }

        const distanceMeters =
          typeof seg.distance === 'number'
            ? seg.distance
            : typeof seg.distanceMeters === 'number'
              ? seg.distanceMeters
              : 0;

        routes.push({
          id: makeId('route', `${startTime}-${endTime}-${i}`),
          mode: normalizeTransportMode(rawType),
          rawActivityType: rawType,
          startTime,
          endTime,
          durationMinutes: durationMinutesBetween(startTime, endTime),
          distanceMeters,
          startCoords,
          endCoords,
          path,
          transitLine,
          transitColor,
          transitStops,
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Format C: Raw Records.json & GPX XML
// ---------------------------------------------------------------------------
function parseRawLocations(
  locations: unknown[],
  pathPoints: Array<{ lat: number; lng: number; time: string }>
): void {
  // Sample generously if Records.json is massive so browser stays snappy
  const stride = locations.length > 50000 ? Math.ceil(locations.length / 50000) : 1;
  for (let i = 0; i < locations.length; i += stride) {
    const loc = locations[i] as Record<string, unknown> | null;
    if (!loc || typeof loc !== 'object') continue;
    const coords = parseCoords(loc);
    const time = parseTimestamp(loc.timestamp ?? loc.timestampMs);
    if (coords && time) {
      pathPoints.push({ lat: coords.lat, lng: coords.lng, time });
    }
  }
}

function parseGpxContent(
  text: string,
  pathPoints: Array<{ lat: number; lng: number; time: string }>
): void {
  // Lightweight regex parser works identically in browser & Node/Vitest without DOMParser dependency
  const trkptRegex =
    /<trkpt[^>]*lat=["']([^"']+)["'][^>]*lon=["']([^"']+)["'][^>]*>([\s\S]*?)<\/trkpt>/gi;
  let match: RegExpExecArray | null;
  while ((match = trkptRegex.exec(text)) !== null) {
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    const inner = match[3] ?? '';
    const timeMatch = /<time>([^<]+)<\/time>/i.exec(inner);
    const time = timeMatch ? parseTimestamp(timeMatch[1]) : null;
    if (Number.isFinite(lat) && Number.isFinite(lng) && time) {
      pathPoints.push({ lat, lng, time });
    }
  }
}

function dateSpan(
  stops: TimelineStop[],
  routes: TimelineRoute[],
  pathPoints: ParsedTimelineData['pathPoints']
): { minDate?: string; maxDate?: string } {
  const entries = [...stops, ...routes].map((e) => e.startTime);
  const times = entries.length > 0 ? entries : pathPoints.map((p) => p.time);
  const dates = times.map(toLocalDateKey).filter(Boolean).sort();
  return { minDate: dates[0], maxDate: dates[dates.length - 1] };
}

/** Converts every time to the local time of the place it happened. */
function finishTimeline(
  stops: TimelineStop[],
  routes: TimelineRoute[],
  pathPoints: ParsedTimelineData['pathPoints'],
  detectedFormats: string[]
): ParsedTimelineData {
  const utcOffsets = collectOffsets([
    ...stops.map((s) => ({ time: s.startTime, coords: s.coords })),
    ...routes.map((r) => ({ time: r.startTime, coords: r.startCoords })),
    ...routes.map((r) => ({ time: r.endTime, coords: r.endCoords })),
    ...pathPoints.map((p) => ({ time: p.time, coords: p })),
  ]);
  const localStops = stops.map((s) => ({
    ...s,
    startUtc: s.startTime,
    startTime: toHolidayTime(s.startTime, s.coords),
    endTime: toHolidayTime(s.endTime, s.coords),
  }));
  const localRoutes = routes.map((r) => ({
    ...r,
    startUtc: r.startTime,
    startTime: toHolidayTime(r.startTime, r.startCoords),
    endTime: toHolidayTime(r.endTime, r.endCoords),
  }));
  const localPoints = pathPoints.map((p) => ({ ...p, time: toHolidayTime(p.time, p) }));
  return {
    stops: localStops,
    routes: localRoutes,
    pathPoints: localPoints,
    detectedFormats,
    utcOffsets,
    ...dateSpan(localStops, localRoutes, localPoints),
  };
}

/**
 * Pure parser for a single Timeline JSON or GPX string.
 */
export function parseTimelineContent(text: string, fileName: string): ParsedTimelineData {
  const stops: TimelineStop[] = [];
  const routes: TimelineRoute[] = [];
  const pathPoints: Array<{ lat: number; lng: number; time: string }> = [];
  const detectedFormats: string[] = [];

  const lower = fileName.toLowerCase();
  if (lower.endsWith('.gpx') || text.trimStart().startsWith('<')) {
    parseGpxContent(text, pathPoints);
    if (pathPoints.length > 0) {
      detectedFormats.push('GPX Track');
    }
  } else {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return { stops, routes, pathPoints, detectedFormats, utcOffsets: [] };
    }

    // Android wraps the segments in an object; iPhone exports the bare list
    const segments = Array.isArray(parsed) ? parsed : parsed.semanticSegments;
    if (Array.isArray(segments)) {
      parseSemanticSegments(segments, stops, routes, pathPoints);
      detectedFormats.push('Google Maps Timeline (On-Device JSON)');
    }
    if (Array.isArray(parsed.timelineObjects)) {
      parseTimelineObjects(parsed.timelineObjects, stops, routes);
      detectedFormats.push('Google Takeout Semantic Location History');
    }
    if (Array.isArray(parsed.locations)) {
      parseRawLocations(parsed.locations, pathPoints);
      detectedFormats.push('Google Takeout Raw Locations (Records.json)');
    }
  }

  return finishTimeline(stops, routes, pathPoints, detectedFormats);
}

/**
 * Parses one or more uploaded Timeline JSON / GPX files and merges & deduplicates them.
 */
export async function parseTimelineFiles(files: File[]): Promise<ParsedTimelineData> {
  const allStops: TimelineStop[] = [];
  const allRoutes: TimelineRoute[] = [];
  const allPathPoints: Array<{ lat: number; lng: number; time: string }> = [];
  const allOffsets: UtcOffset[] = [];
  const formatSet = new Set<string>();

  for (const file of files) {
    const text = await file.text();
    const res = parseTimelineContent(text, file.name);
    allStops.push(...res.stops);
    allRoutes.push(...res.routes);
    allPathPoints.push(...res.pathPoints);
    allOffsets.push(...res.utcOffsets);
    for (const f of res.detectedFormats) formatSet.add(f);
  }

  // Deduplicate stops and routes by startTime + endTime + rough coords
  const seenStops = new Set<string>();
  const dedupedStops = allStops.filter((s) => {
    const key = `${s.startTime}|${s.endTime}|${s.coords.lat.toFixed(4)}|${s.coords.lng.toFixed(4)}`;
    if (seenStops.has(key)) return false;
    seenStops.add(key);
    return true;
  });

  const seenRoutes = new Set<string>();
  const dedupedRoutes = allRoutes.filter((r) => {
    const key = `${r.startTime}|${r.endTime}|${r.mode}`;
    if (seenRoutes.has(key)) return false;
    seenRoutes.add(key);
    return true;
  });

  dedupedStops.sort((a, b) => a.startTime.localeCompare(b.startTime));
  dedupedRoutes.sort((a, b) => a.startTime.localeCompare(b.startTime));
  allPathPoints.sort((a, b) => a.time.localeCompare(b.time));

  return {
    stops: dedupedStops,
    routes: dedupedRoutes,
    pathPoints: allPathPoints,
    detectedFormats: Array.from(formatSet),
    utcOffsets: allOffsets
      .sort((a, b) => a.at - b.at)
      .filter((o, i, all) => i === 0 || o.minutes !== all[i - 1].minutes),
    ...dateSpan(dedupedStops, dedupedRoutes, allPathPoints),
  };
}
