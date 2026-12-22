import type {
  DayEntry,
  DayStats,
  HolidayTrip,
  LatLng,
  ParsedTimelineData,
  PathPoint,
  SketchbookDay,
  SketchPhoto,
  TimelineRoute,
  TimelineStop,
  TransportMode,
} from '../types/sketchbook';
import { formatDistance, TRANSPORT_META } from '../utils/transportMeta';
import { haversineMeters } from '../utils/geo';
import { collectOffsets, localizePhoto, photoToInstant } from './holidayTime';
import { findStopForPhoto, Whereabouts } from './photoPlacement';
import { findStrayPoints } from './timelineCleaner';
import { toLocalDateKey } from './timelineParser';

export function polylineLengthMeters(points: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(points[i - 1], points[i]);
  }
  return Math.round(total);
}

export function downsamplePath(points: LatLng[], maxPoints = 250): LatLng[] {
  if (points.length <= maxPoints) return points;
  const result: LatLng[] = [points[0]];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    result.push(points[Math.round(i * step)]);
  }
  result.push(points[points.length - 1]);
  return result;
}

/**
 * Generates a gentle curved arc for flight paths so they look like an illustrated atlas.
 */
function buildFlightArc(start: LatLng, end: LatLng, segments = 24): LatLng[] {
  const midLat = (start.lat + end.lat) / 2;
  const midLng = (start.lng + end.lng) / 2;
  const dLat = end.lat - start.lat;
  const dLng = end.lng - start.lng;
  const dist = Math.hypot(dLat, dLng);
  // Perpendicular control offset
  const ctrlLat = midLat + dLng * 0.16 * (dist > 0 ? 1 : 0);
  const ctrlLng = midLng - dLat * 0.16 * (dist > 0 ? 1 : 0);

  const pts: LatLng[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const inv = 1 - t;
    pts.push({
      lat: inv * inv * start.lat + 2 * inv * t * ctrlLat + t * t * end.lat,
      lng: inv * inv * start.lng + 2 * inv * t * ctrlLng + t * t * end.lng,
    });
  }
  return pts;
}

function enumerateDates(startDate: string, endDate: string): string[] {
  const sParts = startDate.split('-').map(Number);
  const eParts = endDate.split('-').map(Number);
  if (sParts.length !== 3 || eParts.length !== 3) return [];
  const cur = new Date(sParts[0], sParts[1] - 1, sParts[2]);
  const end = new Date(eParts[0], eParts[1] - 1, eParts[2]);
  const dates: string[] = [];
  let guard = 0;
  while (cur <= end && guard < 120) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, '0');
    const d = String(cur.getDate()).padStart(2, '0');
    dates.push(`${y}-${m}-${d}`);
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return dates;
}

export function recomputeDayStats(
  day: Pick<SketchbookDay, 'entries' | 'unmatchedPhotoIds'>,
  _photos?: Record<string, SketchPhoto>
): DayStats {
  let totalDistanceMeters = 0;
  let walkingMeters = 0;
  let transitMeters = 0;
  let drivingMeters = 0;
  let flightMeters = 0;
  let cyclingMeters = 0;
  let stopCount = 0;
  let photoCount = day.unmatchedPhotoIds.length;
  const modesSet = new Set<TransportMode>();
  const distanceByMode: Partial<Record<TransportMode, number>> = {};

  for (const entry of day.entries) {
    if (entry.kind === 'stop') {
      stopCount++;
      photoCount += entry.stop.photoIds.length;
    } else {
      const r = entry.route;
      const dist = r.distanceMeters || 0;
      totalDistanceMeters += dist;
      modesSet.add(r.mode);
      distanceByMode[r.mode] = (distanceByMode[r.mode] ?? 0) + dist;

      if (r.mode === 'WALKING') walkingMeters += dist;
      else if (TRANSPORT_META[r.mode].isPublicTransit) transitMeters += dist;
      else if (r.mode === 'CAR') drivingMeters += dist;
      else if (r.mode === 'FLYING') flightMeters += dist;
      else if (r.mode === 'CYCLING') cyclingMeters += dist;
    }
  }

  return {
    totalDistanceMeters: Math.round(totalDistanceMeters),
    walkingMeters: Math.round(walkingMeters),
    transitMeters: Math.round(transitMeters),
    drivingMeters: Math.round(drivingMeters),
    flightMeters: Math.round(flightMeters),
    cyclingMeters: Math.round(cyclingMeters),
    stopCount,
    photoCount,
    modesUsed: Array.from(modesSet),
    distanceByMode,
  };
}

function buildDefaultDayTitle(dayNumber: number, entries: DayEntry[]): string {
  const namedStops = entries
    .filter((e): e is { kind: 'stop'; stop: TimelineStop } => e.kind === 'stop')
    .map((e) => e.stop)
    .filter((s) => !s.isUnnamed && s.name.length > 0);

  if (namedStops.length >= 2) {
    return `${namedStops[0].name} & ${namedStops[namedStops.length - 1].name}`;
  }
  if (namedStops.length === 1) {
    return `Exploring ${namedStops[0].name}`;
  }
  return `Holiday Chapter ${dayNumber}`;
}

export function buildDefaultDaySummary(stats: DayStats): string {
  const parts: string[] = [];
  if (stats.stopCount > 0) {
    parts.push(`Visited ${stats.stopCount} ${stats.stopCount === 1 ? 'place' : 'places'}`);
  }
  if (stats.totalDistanceMeters > 0) {
    const modeLabels = stats.modesUsed
      .slice(0, 4)
      .map((m) => TRANSPORT_META[m].shortLabel.toLowerCase());
    const via = modeLabels.length > 0 ? ` via ${modeLabels.join(', ')}` : '';
    parts.push(`traveled ${formatDistance(stats.totalDistanceMeters, 'km')}${via}`);
  }
  if (stats.photoCount > 0) {
    parts.push(`captured ${stats.photoCount} ${stats.photoCount === 1 ? 'snapshot' : 'snapshots'}`);
  }
  if (parts.length === 0) {
    return 'A quiet sketchbook page ready for your notes and memories.';
  }
  const sentence = parts.join(' and ');
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}

/**
 * The rides as the Timeline recorded them. The parts of a ride with a change of line do not count,
 * because when the change was made is only worked out.
 */
export function recordedRides(entries: DayEntry[]): TimelineRoute[] {
  return entries.flatMap((e) => {
    if (e.kind !== 'route') return [];
    if (!e.route.change) return [e.route];
    return e.route.change.whole ? [e.route.change.whole] : [];
  });
}

/** The day with new entries, keeping its totals and automatic summary up to date. */
export function withEntries(day: SketchbookDay, entries: DayEntry[]): SketchbookDay {
  const next = { ...day, entries };
  next.stats = recomputeDayStats(next);
  if (day.summary === buildDefaultDaySummary(day.stats)) next.summary = buildDefaultDaySummary(next.stats);
  return next;
}

export interface AssembleTripOptions {
  title: string;
  subtitle?: string;
  timeline: ParsedTimelineData;
  photos: SketchPhoto[];
  dateStart: string;
  dateEnd: string;
}

export function assembleHolidayTrip(options: AssembleTripOptions): HolidayTrip {
  const { title, subtitle, timeline, photos, dateStart, dateEnd } = options;

  // 1. Filter stops, routes, and pathPoints to [dateStart, dateEnd]
  const filteredStops: TimelineStop[] = timeline.stops
    .filter((s) => {
      const d = toLocalDateKey(s.startTime);
      return d >= dateStart && d <= dateEnd;
    })
    .map((s) => ({ ...s, photoIds: [...s.photoIds] }));

  const filteredPathPoints = timeline.pathPoints.filter((p) => {
    const d = toLocalDateKey(p.time);
    return d >= dateStart && d <= dateEnd;
  });

  // 2. Filter routes and stitch timelinePath breadcrumbs when path is sparse
  const filteredRoutes: TimelineRoute[] = timeline.routes
    .filter((r) => {
      const d = toLocalDateKey(r.startTime);
      return d >= dateStart && d <= dateEnd;
    })
    .map((r) => {
      const clone: TimelineRoute = {
        ...r,
        path: [...r.path],
        transitStops: r.transitStops ? r.transitStops.map((ts) => ({ ...ts })) : undefined,
      };

      if (clone.mode === 'FLYING' && clone.path.length <= 2) {
        clone.path = buildFlightArc(clone.startCoords, clone.endCoords);
      } else if (clone.path.length <= 2 && filteredPathPoints.length > 0) {
        const startMs = new Date(clone.startTime).getTime() - 2 * 60_000;
        const endMs = new Date(clone.endTime).getTime() + 2 * 60_000;
        const stitched: LatLng[] = [];
        for (const pt of filteredPathPoints) {
          const t = new Date(pt.time).getTime();
          if (t >= startMs && t <= endMs) {
            stitched.push({ lat: pt.lat, lng: pt.lng });
          }
        }
        if (stitched.length > 0) {
          clone.path = downsamplePath([clone.startCoords, ...stitched, clone.endCoords], 250);
        }
      } else if (clone.path.length > 250) {
        clone.path = downsamplePath(clone.path, 250);
      }

      if (!clone.distanceMeters || clone.distanceMeters <= 0) {
        clone.distanceMeters = polylineLengthMeters(clone.path);
      }

      return clone;
    });

  // 3. Bucket entries & pathPoints by date
  const stopsByDate = new Map<string, TimelineStop[]>();
  const routesByDate = new Map<string, TimelineRoute[]>();
  const pathByDate = new Map<string, PathPoint[]>();

  for (const s of filteredStops) {
    const d = toLocalDateKey(s.startTime);
    const list = stopsByDate.get(d) ?? [];
    list.push(s);
    stopsByDate.set(d, list);
  }
  for (const r of filteredRoutes) {
    const d = toLocalDateKey(r.startTime);
    const list = routesByDate.get(d) ?? [];
    list.push(r);
    routesByDate.set(d, list);
  }
  for (const p of filteredPathPoints) {
    const d = toLocalDateKey(p.time);
    const list = pathByDate.get(d) ?? [];
    list.push(p);
    pathByDate.set(d, list);
  }

  // 4. Match photos to days
  const photoMap: Record<string, SketchPhoto> = {};
  const photosByDate = new Map<string, SketchPhoto[]>();

  // A photo must not be placed on a point the phone got wrong
  const strays = findStrayPoints(
    [...filteredPathPoints].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)),
    filteredRoutes
  );
  const whereabouts = new Whereabouts(
    filteredStops,
    filteredRoutes,
    filteredPathPoints.filter((p) => !strays.has(p))
  );

  for (const rawPhoto of photos) {
    const p: SketchPhoto = {
      ...whereabouts.locate(localizePhoto(rawPhoto, timeline.utcOffsets)),
    };
    let assignedDate: string | undefined;

    if (p.takenAt) {
      const d = toLocalDateKey(p.takenAt);
      if (d >= dateStart && d <= dateEnd) {
        assignedDate = d;
      }
    }

    // Fallback: match by closest stop GPS if photo had no timestamp inside range
    if (!assignedDate && p.coords && filteredStops.length > 0) {
      let bestDist = Infinity;
      let bestDate: string | undefined;
      for (const s of filteredStops) {
        const dist = haversineMeters(p.coords, s.coords);
        if (dist < bestDist && dist <= 500) {
          bestDist = dist;
          bestDate = toLocalDateKey(s.startTime);
        }
      }
      assignedDate = bestDate;
    }

    // Only keep photos that belong to this trip range (or if no timeline, include on dateStart)
    if (!assignedDate && filteredStops.length === 0 && filteredRoutes.length === 0) {
      assignedDate = dateStart;
    }

    if (assignedDate) {
      p.assignedDayDate = assignedDate;
      photoMap[p.id] = p;
      const list = photosByDate.get(assignedDate) ?? [];
      list.push(p);
      photosByDate.set(assignedDate, list);
    }
  }

  // 5. Build active dates (all dates in range that have stops, routes, photos, or pathPoints;
  //    or full range if <= 14 days so empty days remain visible as blank pages)
  const allDatesInRange = enumerateDates(dateStart, dateEnd);
  const activeDates =
    allDatesInRange.length <= 14
      ? allDatesInRange
      : allDatesInRange.filter(
          (d) =>
            (stopsByDate.get(d)?.length ?? 0) > 0 ||
            (routesByDate.get(d)?.length ?? 0) > 0 ||
            (photosByDate.get(d)?.length ?? 0) > 0 ||
            (pathByDate.get(d)?.length ?? 0) > 0
        );

  const finalDates = activeDates.length > 0 ? activeDates : [dateStart];

  // 6. Assemble each SketchbookDay
  const days: SketchbookDay[] = finalDates.map((date, idx) => {
    const dayStops = stopsByDate.get(date) ?? [];
    const dayRoutes = routesByDate.get(date) ?? [];
    const dayPhotos = photosByDate.get(date) ?? [];
    const rawPath = pathByDate.get(date) ?? [];

    // Match photos to stops on this day
    const unmatchedPhotoIds: string[] = [];
    for (const p of dayPhotos) {
      const bestStop = findStopForPhoto(p, dayStops);
      if (bestStop) {
        bestStop.photoIds.push(p.id);
        photoMap[p.id].assignedStopId = bestStop.id;
      } else {
        unmatchedPhotoIds.push(p.id);
      }
    }

    // Interleave stops and routes chronologically
    const entries: DayEntry[] = [
      ...dayStops.map((stop): DayEntry => ({ kind: 'stop', stop })),
      ...dayRoutes.map((route): DayEntry => ({ kind: 'route', route })),
    ].sort((a, b) => {
      const aItem = a.kind === 'stop' ? a.stop : a.route;
      const bItem = b.kind === 'stop' ? b.stop : b.route;
      const aTime = aItem.startUtc ?? aItem.startTime;
      const bTime = bItem.startUtc ?? bItem.startTime;
      if (aTime !== bTime) return aTime.localeCompare(bTime);
      // Put stop before route if exact same timestamp
      return a.kind === 'stop' ? -1 : 1;
    });

    // Link fromPlaceName & toPlaceName on routes from neighboring stops
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.kind !== 'route') continue;
      for (let prev = i - 1; prev >= 0; prev--) {
        if (entries[prev].kind === 'stop') {
          entry.route.fromPlaceName = (entries[prev] as { kind: 'stop'; stop: TimelineStop }).stop.name;
          break;
        }
      }
      for (let next = i + 1; next < entries.length; next++) {
        if (entries[next].kind === 'stop') {
          entry.route.toPlaceName = (entries[next] as { kind: 'stop'; stop: TimelineStop }).stop.name;
          break;
        }
      }
    }

    const dayNumber = idx + 1;
    const stats = recomputeDayStats({ entries, unmatchedPhotoIds }, photoMap);

    return {
      date,
      dayNumber,
      title: buildDefaultDayTitle(dayNumber, entries),
      summary: buildDefaultDaySummary(stats),
      entries,
      unmatchedPhotoIds,
      rawPathPoints: rawPath,
      stats,
    };
  });

  const now = new Date().toISOString();
  return {
    id: `trip-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: title.trim() || 'My Holiday Sketchbook',
    subtitle: subtitle?.trim() || `${dateStart} to ${dateEnd}`,
    dateStart,
    dateEnd,
    createdAt: now,
    updatedAt: now,
    utcOffsets: timeline.utcOffsets,
    days,
    photos: photoMap,
  };
}

export interface AddPhotosResult {
  trip: HolidayTrip;
  addedIds: string[];
  duplicateCount: number;
  outsideCount: number;
}

function photoKey(photo: SketchPhoto): string {
  const seconds = photo.takenAt ? Math.floor(new Date(photo.takenAt).getTime() / 1000) : '';
  return `${photo.fileName.toLowerCase()}|${seconds}`;
}

function emptyDay(date: string): SketchbookDay {
  const stats = recomputeDayStats({ entries: [], unmatchedPhotoIds: [] });
  return {
    date,
    dayNumber: 0,
    title: '',
    summary: buildDefaultDaySummary(stats),
    entries: [],
    unmatchedPhotoIds: [],
    rawPathPoints: [],
    stats,
  };
}

/**
 * Adds photos to a finished trip without touching titles, notes or existing photos.
 * Photos with no date go on `fallbackDate`, the day the user is looking at.
 */
export function addPhotosToTrip(
  trip: HolidayTrip,
  newPhotos: SketchPhoto[],
  fallbackDate: string
): AddPhotosResult {
  const entries = trip.days.flatMap((d) => d.entries);
  const stops = entries.flatMap((e) => (e.kind === 'stop' ? [e.stop] : []));
  const whereabouts = new Whereabouts(
    stops,
    recordedRides(entries),
    trip.days.flatMap((d) => d.rawPathPoints)
  );

  // Older trips store real instants, so photos have to match that instead of holiday time
  const legacyOffsets = trip.utcOffsets
    ? null
    : collectOffsets(stops.map((s) => ({ time: s.startTime, coords: s.coords })));
  const prepare = (photo: SketchPhoto) =>
    whereabouts.locate(
      legacyOffsets
        ? photoToInstant(photo, legacyOffsets)
        : localizePhoto(photo, trip.utcOffsets ?? [])
    );

  const days = new Map(trip.days.map((d) => [d.date, d]));
  const photos = { ...trip.photos };
  const seen = new Set(Object.values(trip.photos).map(photoKey));
  const addedIds: string[] = [];
  let duplicateCount = 0;
  let outsideCount = 0;

  for (const raw of newPhotos) {
    const photo = prepare(raw);
    const key = photoKey(photo);
    if (seen.has(key)) {
      duplicateCount++;
      continue;
    }
    const date = photo.takenAt ? toLocalDateKey(photo.takenAt) : fallbackDate;
    if (!days.has(date) && (date < trip.dateStart || date > trip.dateEnd)) {
      outsideCount++;
      continue;
    }
    seen.add(key);

    const day = days.get(date) ?? emptyDay(date);
    const stop = findStopForPhoto(
      photo,
      day.entries.flatMap((e) => (e.kind === 'stop' ? [e.stop] : []))
    );
    const nextDay: SketchbookDay = {
      ...day,
      entries: day.entries.map((e) =>
        e.kind === 'stop' && e.stop.id === stop?.id
          ? { kind: 'stop', stop: { ...e.stop, photoIds: [...e.stop.photoIds, photo.id] } }
          : e
      ),
      unmatchedPhotoIds: stop ? day.unmatchedPhotoIds : [...day.unmatchedPhotoIds, photo.id],
    };
    nextDay.stats = recomputeDayStats(nextDay);
    // Refresh the automatic summary, but never one the user has written
    if (day.summary === buildDefaultDaySummary(day.stats)) {
      nextDay.summary = buildDefaultDaySummary(nextDay.stats);
    }
    days.set(date, nextDay);
    photos[photo.id] = { ...photo, assignedDayDate: date, assignedStopId: stop?.id };
    addedIds.push(photo.id);
  }

  return {
    trip: {
      ...trip,
      photos,
      days: [...days.values()]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((d, i) => ({
          ...d,
          dayNumber: i + 1,
          title: d.title || (d.dayNumber === 0 ? buildDefaultDayTitle(i + 1, []) : ''),
        })),
    },
    addedIds,
    duplicateCount,
    outsideCount,
  };
}
