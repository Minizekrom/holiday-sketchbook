import { describe, expect, it } from 'vitest';
import type { DayEntry, HolidayTrip, PathPoint, TimelineRoute, TransitLineMatch, TransportMode } from '../../types/sketchbook';
import { findStrayPoints, findWalkingEnds } from '../timelineCleaner';
import { parseTimelineContent } from '../timelineParser';
import { recomputeDayStats, recordedRides } from '../tripAssembler';
import { cleanTrip, findSplitRides, joinSplitRide, undoCleanup } from '../tripCleanup';

const LAT = 35;
const time = (min: number, sec = 0) =>
  `2025-06-10T${String(10 + Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
const pt = (min: number, lng: number, lat = LAT, extra: Partial<PathPoint> = {}): PathPoint => ({
  lat,
  lng,
  time: time(min),
  ...extra,
});

function leg(id: string, mode: TransportMode, from: PathPoint, to: PathPoint, extra: Partial<TimelineRoute> = {}): TimelineRoute {
  const start = { lat: from.lat, lng: from.lng };
  const end = { lat: to.lat, lng: to.lng };
  return {
    id,
    mode,
    startTime: from.time,
    endTime: to.time,
    durationMinutes: 10,
    distanceMeters: 1000,
    startCoords: start,
    endCoords: end,
    path: [start, end],
    ...extra,
  };
}

function trip(routes: TimelineRoute[], rawPathPoints: PathPoint[] = [], between: DayEntry[] = []): HolidayTrip {
  const entries: DayEntry[] = routes.map((route) => ({ kind: 'route', route }));
  entries.splice(1, 0, ...between);
  return {
    id: 't',
    title: 'T',
    dateStart: '2025-06-10',
    dateEnd: '2025-06-10',
    createdAt: '',
    updatedAt: '',
    photos: {},
    days: [
      {
        date: '2025-06-10',
        dayNumber: 1,
        title: 'Day',
        summary: 'Mine',
        entries,
        unmatchedPhotoIds: [],
        rawPathPoints,
        stats: recomputeDayStats({ entries, unmatchedPhotoIds: [] }),
      },
    ],
  };
}
const routesOf = (t: HolidayTrip) =>
  t.days.flatMap((d) => d.entries.flatMap((e) => (e.kind === 'route' ? [e.route] : [])));

// A bus doing about 9 m/s: 0.006 degrees (550 m) a minute
const ride = [1, 2, 3, 4, 5, 6, 7, 8].map((m) => pt(m, 135 + m * 0.006));
const bus = leg('bus', 'BUS', pt(0, 135), pt(9, 135.054));

describe('findStrayPoints', () => {
  it('finds one point that jumps away and straight back', () => {
    const bad = pt(4, 135.024, LAT + 0.05);
    const points = ride.map((p, i) => (i === 3 ? bad : p));
    expect([...findStrayPoints(points, [bus])]).toEqual([bad]);
  });

  it('finds a few bad points in a row', () => {
    const bad = [pt(4, 135.024, LAT + 0.05), pt(5, 135.024, LAT + 0.0501)];
    const points = [...ride.slice(0, 3), ...bad, ...ride.slice(5)];
    expect(findStrayPoints(points, [bus])).toEqual(new Set(bad));
  });

  it('keeps a real detour at the speed of the rest of the ride', () => {
    const detour = [pt(1, 135.006), pt(2, 135.006, LAT + 0.005), pt(3, 135.006, LAT + 0.01), pt(4, 135.006, LAT + 0.005), pt(5, 135.0065), pt(6, 135.012)];
    expect(findStrayPoints(detour, [leg('b', 'BUS', pt(0, 135), pt(7, 135.018))]).size).toBe(0);
  });

  it('keeps flights, fast trains and points after a long gap', () => {
    const train = [0, 1, 2, 3, 4].map((m) => pt(m, 135 + m * 0.05)); // about 76 m/s
    expect(findStrayPoints(train, [leg('t', 'TRAIN', train[0], train[4])]).size).toBe(0);
    const flight = [pt(0, 135), pt(30, 138), pt(60, 141)];
    expect(findStrayPoints(flight, [leg('f', 'FLYING', flight[0], flight[2])]).size).toBe(0);
    expect(findStrayPoints([pt(0, 135), pt(120, 135.2), pt(240, 135)], []).size).toBe(0);
  });

  it('drops points the phone itself was unsure of', () => {
    const unsure = pt(4, 135.024, LAT, { accuracyMeters: 900 });
    const points = [pt(1, 135.006, LAT, { accuracyMeters: 20 }), unsure, pt(6, 135.03)];
    expect([...findStrayPoints(points, [])]).toEqual([unsure]);
  });

  it('copes with nothing, one point and two points at the same moment', () => {
    expect(findStrayPoints([], [bus]).size).toBe(0);
    expect(findStrayPoints([pt(1, 135)], [bus]).size).toBe(0);
    expect(findStrayPoints([pt(1, 135), pt(1, 135.0001), pt(1, 135)], []).size).toBe(0);
  });
});

describe('findWalkingEnds', () => {
  it('leaves out the walk to the stop but not the ride', () => {
    const walk = [pt(-1 + 1, 135, LAT + 0.001), pt(1, 135, LAT + 0.0005), pt(2, 135)];
    const riding = [3, 4, 5, 6, 7, 8].map((m) => pt(m, 135 + (m - 2) * 0.006));
    const found = findWalkingEnds([...walk, ...riding], leg('b', 'BUS', walk[0], pt(9, 135.042)));
    expect([...found]).toEqual(walk.slice(0, 2));
  });

  it('never touches walks', () => {
    expect(findWalkingEnds([pt(0, 135), pt(1, 135.0005)], leg('w', 'WALKING', pt(0, 135), pt(9, 135.01))).size).toBe(0);
  });
});

describe('cleanTrip and undoCleanup', () => {
  const bad = pt(4, 135.024, LAT + 0.05);
  const points = ride.map((p, i) => (i === 3 ? bad : p));
  const path = [bus.startCoords, ...points.map(({ lat, lng }) => ({ lat, lng })), bus.endCoords];

  it('takes stray points off the ride and the day, and puts them all back', () => {
    const before = trip([{ ...bus, path }], points);
    const cleaned = cleanTrip(before);
    expect(cleaned.cleanup).toEqual({ strayPoints: 1, tidiedRides: 1, joinedLegs: 0 });
    expect(routesOf(cleaned)[0].path).toHaveLength(path.length - 1);
    expect(cleaned.days[0].rawPathPoints).not.toContainEqual(bad);
    expect(cleaned.days[0].summary).toBe('Mine');
    expect(cleanTrip(cleaned)).toBe(cleaned);
    expect(undoCleanup(cleaned)).toEqual(before);
  });

  it('cleans the GPS line kept under a matched ride without changing the line', () => {
    const track = [bus.startCoords, bus.endCoords];
    const match: TransitLineMatch = { status: 'matched', candidates: [], chosenOsmId: 1, original: { path } };
    const cleaned = routesOf(cleanTrip(trip([{ ...bus, path: track, transitLine: 'Bus 5', lineMatch: match }], points)))[0];
    expect(cleaned.path).toBe(track);
    expect(cleaned.transitLine).toBe('Bus 5');
    expect(cleaned.lineMatch?.original?.path).toHaveLength(path.length - 1);
  });

  it('looks up unmatched rides again, except ones the user turned down', () => {
    const none: TransitLineMatch = { status: 'none', candidates: [] };
    const cleaned = routesOf(
      cleanTrip(trip([{ ...bus, lineMatch: none }, leg('x', 'TRAIN', pt(60, 136), pt(70, 136.1), { lineMatch: { ...none, dismissed: true } })]))
    );
    expect(cleaned[0].lineMatch).toBeUndefined();
    expect(cleaned[1].lineMatch?.dismissed).toBe(true);
  });

  it('joins a walk cut in three, and undo keeps a note written since', () => {
    const parts = [
      leg('w1', 'WALKING', pt(0, 135), pt(10, 135.01), { note: 'a' }),
      leg('w2', 'WALKING', pt(11, 135.0105), pt(20, 135.02)),
      leg('w3', 'WALKING', pt(20, 135.02), pt(30, 135.03), { toPlaceName: 'Park' }),
    ];
    const cleaned = cleanTrip(trip(parts));
    expect(cleaned.cleanup?.joinedLegs).toBe(2);
    const [joined] = routesOf(cleaned);
    expect(joined).toMatchObject({ id: 'w1', durationMinutes: 30, distanceMeters: 3000, toPlaceName: 'Park', note: 'a' });
    expect(undoCleanup(cleaned)).toEqual(trip(parts));

    const noted = structuredClone(cleaned);
    routesOf(noted)[0].note = 'a, and ice cream';
    expect(routesOf(undoCleanup(noted)).map((r) => r.note)).toEqual(['a, and ice cream', undefined, undefined]);
  });

  it('does not join walks with a stop, a long gap or a jump between them, nor two trains', () => {
    const w = (id: string, a: number, b: number, lng: number) => leg(id, 'WALKING', pt(a, lng), pt(b, lng + 0.01));
    const stop: DayEntry = {
      kind: 'stop',
      stop: { id: 's', name: 'Cafe', coords: { lat: LAT, lng: 135.01 }, startTime: time(10), endTime: time(11), durationMinutes: 1, photoIds: [] },
    };
    expect(cleanTrip(trip([w('a', 0, 10, 135), w('b', 11, 20, 135.01)], [], [stop])).cleanup?.joinedLegs).toBe(0);
    expect(cleanTrip(trip([w('a', 0, 10, 135), w('b', 30, 40, 135.01)])).cleanup?.joinedLegs).toBe(0);
    expect(cleanTrip(trip([w('a', 0, 10, 135), w('b', 11, 20, 135.05)])).cleanup?.joinedLegs).toBe(0);
    const trains = [leg('a', 'TRAIN', pt(0, 135), pt(10, 135.05)), leg('b', 'TRAIN', pt(11, 135.05), pt(20, 135.1))];
    expect(cleanTrip(trip(trains)).cleanup?.joinedLegs).toBe(0);
  });

  it('reads how sure the phone was from Records.json', () => {
    const { pathPoints } = parseTimelineContent(
      JSON.stringify({ locations: [{ latitudeE7: 350000000, longitudeE7: 1350000000, accuracy: 1500, timestamp: '2025-06-10T01:00:00Z' }] }),
      'Records.json'
    );
    expect(pathPoints[0].accuracyMeters).toBe(1500);
  });
});

describe('rides cut in two', () => {
  const none: TransitLineMatch = { status: 'none', candidates: [] };
  const halves = (extra: Partial<TimelineRoute> = {}) => [
    leg('a', 'TRAIN', pt(0, 135), pt(10, 135.05), { lineMatch: none }),
    leg('b', 'TRAIN', pt(11, 135.052), pt(20, 135.1), { lineMatch: none, ...extra }),
  ];
  const cleaned = (routes: TimelineRoute[]): HolidayTrip => ({
    ...trip(routes),
    cleanup: { strayPoints: 0, tidiedRides: 0, joinedLegs: 0 },
  });
  const fits: TransitLineMatch = {
    status: 'matched',
    chosenOsmId: 7,
    candidates: [{ osmId: 7, line: 'Blue Line', path: [{ lat: LAT, lng: 135 }, { lat: LAT, lng: 135.1 }], stops: [], offTrackMeters: 5 }],
  };

  it('are joined only when the whole fits a line, and can be undone', () => {
    const before = cleaned(halves());
    const [pair] = findSplitRides(before);
    expect(pair).toMatchObject({ firstId: 'a', secondId: 'b' });
    expect(joinSplitRide(before, pair, none)).toBe(before);

    const joined = joinSplitRide(before, pair, fits);
    expect(routesOf(joined)).toHaveLength(1);
    expect(routesOf(joined)[0].transitLine).toBe('Blue Line');
    expect(joined.cleanup?.joinedLegs).toBe(1);
    expect(routesOf(undoCleanup(joined))).toEqual(halves());
  });

  it('are not suggested after two different lines, an answer from the user, or no cleanup', () => {
    const on = (line: string): Partial<TimelineRoute> => ({ transitLine: line, lineMatch: { ...fits } });
    const [a] = halves();
    expect(findSplitRides(cleaned([{ ...a, ...on('Blue') }, halves(on('Red'))[1]]))).toEqual([]);
    expect(findSplitRides(cleaned([{ ...a, ...on('Blue') }, halves(on('Blue'))[1]]))).toHaveLength(1);
    expect(findSplitRides(cleaned(halves({ lineMatch: { ...none, dismissed: true } })))).toEqual([]);
    expect(findSplitRides(trip(halves()))).toEqual([]);
  });
});

describe('rides split at a change of line', () => {
  /** The bus ride as one recorded ride, split in two */
  function splitBus(points: PathPoint[], extra: Partial<TimelineRoute> = {}) {
    const whole = leg('bus', 'BUS', pt(0, 135), pt(9, 135.054), {
      path: [pt(0, 135), ...points, pt(9, 135.054)].map(({ lat, lng }) => ({ lat, lng })),
      ...extra,
    });
    const first = leg('bus', 'BUS', pt(0, 135), pt(4, 135.024), {
      transitLine: 'Bus 1',
      change: { rideId: 'bus', part: 0, whole },
    });
    const second = leg('bus~2', 'BUS', pt(4, 135.024), pt(9, 135.054), {
      transitLine: 'Bus 2',
      change: { rideId: 'bus', part: 1, at: 'Change at Market' },
    });
    return { whole, first, second };
  }
  const bad = pt(4, 135.024, LAT + 0.05);
  const noisy = ride.map((p, i) => (i === 3 ? bad : p));

  it('cleans the recorded ride and leaves its parts alone, and undoes it', () => {
    const { whole, first, second } = splitBus(noisy);
    const before = trip([first, second], noisy);
    const cleaned = cleanTrip(before);
    const [a, b] = routesOf(cleaned);
    expect(a.change?.whole?.path).toHaveLength(whole.path.length - 1);
    expect({ ...a, change: undefined }).toEqual({ ...first, change: undefined });
    expect(b).toEqual(second);
    expect(routesOf(undoCleanup(cleaned))).toEqual([first, second]);
  });

  it('goes back to the legs cleanup joined when that is undone', () => {
    const one = leg('bus', 'BUS', pt(0, 135), pt(4, 135.024));
    const two = leg('later', 'BUS', pt(5, 135.024), pt(9, 135.054));
    const { first, second } = splitBus(ride, { joinedFrom: [one, two] });
    const t = { ...trip([first, second]), cleanup: { strayPoints: 0, tidiedRides: 0, joinedLegs: 1 } };
    expect(routesOf(undoCleanup(t)).map((r) => r.id)).toEqual(['bus', 'later']);
  });

  it('are not joined to a neighbour when the split happened during the lookup', () => {
    const before = leg('before', 'BUS', pt(0, 134.99), pt(1, 135));
    const { first, second } = splitBus(ride);
    const t = { ...trip([before, first, second]), cleanup: { strayPoints: 0, tidiedRides: 0, joinedLegs: 0 } };
    const pair = { firstId: 'before', secondId: 'bus', joined: before };
    const match: TransitLineMatch = { status: 'choose', candidates: [] };
    expect(routesOf(joinSplitRide(t, pair, match)).map((r) => r.id)).toEqual(['before', 'bus', 'bus~2']);
  });

  it('count as the ride that was recorded, not as parts with worked out times', () => {
    const { whole, first, second } = splitBus(ride);
    expect(recordedRides(trip([first, second]).days[0].entries)).toEqual([whole]);
  });

  it('are not taken for one ride the Timeline cut in two', () => {
    const { first, second } = splitBus(ride);
    const none = { status: 'none' as const, candidates: [] };
    const parts = [first, second].map((r) => ({ ...r, transitLine: undefined, lineMatch: none }));
    const t = { ...trip(parts), cleanup: { strayPoints: 0, tidiedRides: 0, joinedLegs: 0 } };
    expect(findSplitRides(t)).toEqual([]);
  });
});
