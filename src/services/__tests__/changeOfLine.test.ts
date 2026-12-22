import { describe, expect, it } from 'vitest';
import type { DayEntry, HolidayTrip, LatLng, TimelineRoute } from '../../types/sketchbook';
import {
  chooseWay,
  findChanges,
  middlePoints,
  needsChangeLookup,
  putBackRide,
  recordWays,
  surroundingsOf,
  wayName,
} from '../changeOfLine';
import { recomputeDayStats } from '../tripAssembler';
import { matchTransitLine, prepareLines, recordLineMatch, type OverpassElement } from '../transitMatcher';

// A small city on a grid. 0.01 degrees is about 1.1 km north or 0.9 km east
const at = (lat: number, lng: number): LatLng => ({ lat, lng });

let nextId = 1;
/** A subway line through these points, with a station at each. */
function line(name: string, stations: Array<[string, number, number]>): OverpassElement[] {
  const nodes = stations.map(([n]) => ({ type: 'node' as const, id: nextId++, tags: { name: n } }));
  return [
    {
      type: 'relation',
      id: nextId++,
      tags: { type: 'route', route: 'subway', name },
      members: [
        ...stations.map(([, lat, lon], i) => ({ type: 'node' as const, ref: nodes[i].id, role: 'stop', lat, lon })),
        { type: 'way', ref: nextId++, role: '', geometry: stations.map(([, lat, lon]) => ({ lat, lon })) },
      ],
    },
    ...nodes,
  ];
}

const EAST = line('East Line', [
  ['Home', 35, 135],
  ['E1', 35, 135.01],
  ['Cross', 35, 135.02],
  ['E3', 35, 135.03],
  ['E4', 35, 135.04],
]);
const NORTH = line('North Line', [
  ['S1', 34.99, 135.02],
  ['Cross', 35.0005, 135.0205],
  ['N1', 35.01, 135.02],
  ['Tower', 35.02, 135.02],
  ['N3', 35.03, 135.02],
]);
// Another way round: up first, then across
const WEST = line('West Line', [
  ['Home', 35, 135],
  ['W1', 35.01, 135],
  ['Park', 35.02, 135],
  ['W3', 35.03, 135],
]);
const TOP = line('Top Line', [
  ['T0', 35.02, 134.99],
  ['Park', 35.02, 135],
  ['T1', 35.02, 135.01],
  ['Tower', 35.02, 135.02],
]);

function ride(path: LatLng[], extra: Partial<TimelineRoute> = {}): TimelineRoute {
  return {
    id: 'ride',
    mode: 'SUBWAY',
    startTime: '2025-06-10T23:50:00',
    endTime: '2025-06-11T00:10:00',
    durationMinutes: 20,
    distanceMeters: 4000,
    startCoords: path[0],
    endCoords: path[path.length - 1],
    path,
    lineMatch: { status: 'none', candidates: [] },
    ...extra,
  };
}
const VIA_CROSS = [
  at(35.0003, 135),
  at(35.0004, 135.006),
  at(34.9996, 135.014),
  at(35.006, 135.0204),
  at(35.014, 135.0197),
  at(35.0198, 135.0201),
];
const ENDS_ONLY = [VIA_CROSS[0], VIA_CROSS[VIA_CROSS.length - 1]];

const find = (route: TimelineRoute, elements: OverpassElement[], changes: 1 | 2 = 1) =>
  findChanges(route, prepareLines(route.mode, elements), changes);

function trip(...routes: TimelineRoute[]): HolidayTrip {
  const entries: DayEntry[] = routes.map((route) => ({ kind: 'route', route }));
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
        rawPathPoints: [],
        stats: recomputeDayStats({ entries, unmatchedPhotoIds: [] }),
      },
    ],
  };
}
const routesOf = (t: HolidayTrip) =>
  t.days.flatMap((d) => d.entries.flatMap((e) => (e.kind === 'route' ? [e.route] : [])));
const split = (route: TimelineRoute, elements: OverpassElement[], changes: 1 | 2 = 1) =>
  routesOf(recordWays(trip(route), route.id, find(route, elements, changes)));

describe('findChanges', () => {
  it('splits a ride where its two lines meet', () => {
    const route = ride(VIA_CROSS);
    expect(find(route, [...EAST, ...NORTH, ...WEST, ...TOP]).status).toBe('matched');
    const parts = split(route, [...EAST, ...NORTH, ...WEST, ...TOP]);
    expect(parts.map((p) => p.transitLine)).toEqual(['East Line', 'North Line']);
    expect(parts[0].transitStops?.map((s) => s.name)).toEqual(['Home', 'E1', 'Cross']);
    expect(parts[1].transitStops?.map((s) => s.name)).toEqual(['Cross', 'N1', 'Tower']);
    expect(parts.map((p) => p.change?.at)).toEqual([undefined, 'Change at Cross']);
  });

  it('shares out the distance, time and GPS trail, also past midnight', () => {
    const parts = split(ride(VIA_CROSS), [...EAST, ...NORTH]);
    expect(parts[0].distanceMeters + parts[1].distanceMeters).toBe(4000);
    expect(parts[0].durationMinutes + parts[1].durationMinutes).toBe(20);
    expect(parts[0].startTime).toBe('2025-06-10T23:50:00');
    expect(parts[0].endTime).toBe(parts[1].startTime);
    expect(parts[0].endTime > parts[0].startTime && parts[0].endTime < parts[1].endTime).toBe(true);
    expect(parts[1].endTime).toBe('2025-06-11T00:10:00');
    expect(parts.map((p) => p.lineMatch?.original?.path.length)).toEqual([4, 4]);
  });

  it('asks which way when there are no GPS points to tell', () => {
    const match = find(ride(ENDS_ONLY), [...EAST, ...NORTH, ...WEST, ...TOP]);
    expect(match.status).toBe('choose');
    expect(match.ways?.map(wayName).sort()).toEqual(['East Line, then North Line', 'West Line, then Top Line']);
  });

  it('asks even about the only way when there are no GPS points', () => {
    const match = find(ride(ENDS_ONLY), [...EAST, ...NORTH]);
    expect(match.status).toBe('choose');
    expect(match.ways).toHaveLength(1);
  });

  it('takes the way but asks about the part where two services share the track', () => {
    const express = line('Airport Express', [
      ['Home', 35, 135],
      ['Cross', 35, 135.02],
      ['E4', 35, 135.04],
    ]);
    const lines = [...EAST, ...express, ...NORTH];
    expect(find(ride(VIA_CROSS), lines)).toMatchObject({ status: 'matched', ways: [{}] });
    const parts = split(ride(VIA_CROSS), lines);
    expect(parts[0].lineMatch?.status).toBe('choose');
    expect(parts[0].lineMatch?.candidates.map((c) => c.line).sort()).toEqual(['Airport Express', 'East Line']);
    expect(parts[1].transitLine).toBe('North Line');
  });

  it('does not change to a line running the wrong way', () => {
    const southbound = line('North Line', [
      ['N3', 35.03, 135.02],
      ['Tower', 35.02, 135.02],
      ['N1', 35.01, 135.02],
      ['Cross', 35, 135.02],
    ]);
    expect(find(ride(VIA_CROSS), [...EAST, ...southbound]).status).toBe('none');
  });

  it('does not invent a change when the trail went somewhere else', () => {
    const elsewhere = [at(35, 135), at(35.012, 135.004), at(35.012, 135.01), at(35.013, 135.014), at(35.02, 135.02)];
    expect(find(ride(elsewhere), [...EAST, ...NORTH])).toEqual({
      status: 'none',
      candidates: [],
      changesChecked: true,
    });
  });

  it('is not put off by one GPS point that is far out', () => {
    const noisy = [...VIA_CROSS];
    noisy.splice(2, 0, at(35.01, 135.05));
    expect(find(ride(noisy), [...EAST, ...NORTH]).status).toBe('matched');
  });

  it('finds three lines', () => {
    const hill = line('Hill Line', [
      ['Tower', 35.02, 135.02],
      ['H1', 35.02, 135.03],
      ['Hill', 35.02, 135.04],
    ]);
    const path = [...VIA_CROSS, at(35.0203, 135.026), at(35.0197, 135.034), at(35.02, 135.04)];
    const route = ride(path, { distanceMeters: 6000 });
    const lines = [...EAST, ...NORTH, ...hill];
    expect(find(route, lines).status).toBe('none');
    const parts = split(route, lines, 2);
    expect(parts.map((p) => p.transitLine)).toEqual(['East Line', 'North Line', 'Hill Line']);
    expect(parts.map((p) => p.change?.at)).toEqual([undefined, 'Change at Cross', 'Change at Tower']);
    expect(new Set(parts.map((p) => p.id)).size).toBe(3);
  });

  it('changes onto a loop line and rides past the point where the loop starts', () => {
    const loop = line('Loop Line', [
      ['N1', 35.01, 135.02],
      ['Tower', 35.02, 135.02],
      ['L1', 35.02, 135.04],
      ['L2', 35, 135.04],
      ['Cross', 35, 135.02],
      ['N1', 35.01, 135.02],
    ]);
    const parts = split(ride(VIA_CROSS), [...EAST, ...loop]);
    expect(parts.map((p) => p.transitLine)).toEqual(['East Line', 'Loop Line']);
    expect(parts[1].transitStops?.map((s) => s.name)).toEqual(['Cross', 'N1', 'Tower']);
  });

  it('reads a loop line the right way round when its first station is just before the start of its track', () => {
    const stations: Array<[string, number, number]> = [
      ['L2', 35, 135.04],
      ['Cross', 35, 135.02],
      ['N1', 35.01, 135.02],
      ['Tower', 35.02, 135.02],
      ['L1', 35.02, 135.04],
    ];
    const loop = line('Loop Line', stations);
    // The track is stored from between L2 and Cross, so L2 comes last along it
    loop[0].members!.at(-1)!.geometry = [
      { lat: 35, lon: 135.03 },
      { lat: 35, lon: 135.02 },
      { lat: 35.02, lon: 135.02 },
      { lat: 35.02, lon: 135.04 },
      { lat: 35, lon: 135.04 },
      { lat: 35, lon: 135.03 },
    ];
    const parts = split(ride(VIA_CROSS), [...EAST, ...loop]);
    expect(parts[1]?.transitStops?.map((s) => s.name)).toEqual(['Cross', 'N1', 'Tower']);
  });

  it('says where to walk when the stations differ, but not for one name in two scripts', () => {
    const named = (name: string) =>
      line('North Line', [
        [name, 35.0005, 135.0205],
        ['N1', 35.01, 135.02],
        ['Tower', 35.02, 135.02],
      ]);
    expect(split(ride(VIA_CROSS), [...EAST, ...named('Cross Street')])[1].change?.at).toBe(
      'Change from Cross to Cross Street'
    );
    expect(split(ride(VIA_CROSS), [...EAST, ...named('西九条')])[1].change?.at).toBe('Change at Cross');
  });

  it('keeps to ways that use the line the ride is already named after', () => {
    const lines = [...EAST, ...NORTH];
    expect(find(ride(VIA_CROSS, { transitLine: 'North Line' }), lines).status).toBe('matched');
    expect(find(ride(VIA_CROSS, { transitLine: 'Keihan Main Line' }), lines).status).toBe('none');
  });

  it('keeps a name the user typed on the part it belongs to', () => {
    const parts = split(ride(VIA_CROSS, { transitLine: 'My North Line' }), [...EAST, ...NORTH]);
    expect(parts.map((p) => p.transitLine)).toEqual(['East Line', 'My North Line']);
  });

  it('tells apart two ways with the same lines that change at unnamed stops', () => {
    // Two lines that meet twice, 1.8 km apart, at stops without a name
    const bare = (name: string, points: Array<[number, number]>) => {
      const [relation] = line(name, points.map(([lat, lng]) => ['', lat, lng]));
      return [relation];
    };
    const lines = [
      ...bare('Bus 1', [[35, 135], [35, 135.01], [35, 135.02], [35, 135.03], [35, 135.04]]),
      ...bare('Bus 2', [[35.001, 135.01], [35.004, 135.02], [35.001, 135.03], [35.01, 135.035], [35.02, 135.035]]),
    ];
    const route = ride([at(35, 135), at(35.02, 135.035)]);
    const ways = find(route, lines).ways!;
    expect(ways.length).toBeGreaterThan(1);
    expect(new Set(ways.map((w) => w.id)).size).toBe(ways.length);
    expect(new Set(ways.map((w) => w.parts[1].change?.at)).size).toBe(ways.length);
    const parts = routesOf(chooseWay(trip({ ...route, lineMatch: find(route, lines) }), 'ride', ways[1].id));
    expect(parts[1].startCoords).toEqual(ways[1].parts[1].startCoords);
  });
});

describe('needsChangeLookup', () => {
  it('is for rides that fit no single line, once', () => {
    const none = { status: 'none' as const, candidates: [] };
    expect(needsChangeLookup(ride(VIA_CROSS))).toBe(true);
    expect(needsChangeLookup(ride(VIA_CROSS, { lineMatch: undefined }))).toBe(false);
    expect(needsChangeLookup(ride(VIA_CROSS, { lineMatch: { ...none, changesChecked: true } }))).toBe(false);
    expect(needsChangeLookup(ride(VIA_CROSS, { lineMatch: { ...none, dismissed: true } }))).toBe(false);
  });

  it('leaves out ferries, walks, and very short or long rides', () => {
    expect(needsChangeLookup(ride(VIA_CROSS, { mode: 'FERRY' }))).toBe(false);
    expect(needsChangeLookup(ride(VIA_CROSS, { mode: 'WALKING' }))).toBe(false);
    expect(needsChangeLookup(ride([at(35, 135), at(35.004, 135)]))).toBe(false);
    expect(needsChangeLookup(ride([at(35, 135), at(36.5, 135)]))).toBe(false);
  });
});

describe('a ride one line nearly explains', () => {
  // Hanzomon then Oedo: the first line stops 1.1 km short of the place visited next. The phone
  // noticed the end of the ride too early, 450 m past the station where the lines meet
  const path = [at(35.0003, 135), at(35.0004, 135.006), at(34.9996, 135.014), at(35.004, 135.02)];
  const lines = [...EAST, ...NORTH];
  const place = (id: string, coords: LatLng): DayEntry => ({
    kind: 'stop',
    stop: { id, name: id, coords, startTime: '', endTime: '', durationMinutes: 1, photoIds: [] },
  });
  const walk = (meters: number): DayEntry => ({
    kind: 'route',
    route: ride([at(35.004, 135.02), at(35.0044, 135.02)], { id: 'walk', mode: 'WALKING', distanceMeters: meters, lineMatch: undefined }),
  });
  const base = ride(path, { distanceMeters: 2600 });
  const matched = recordLineMatch({ ...base, lineMatch: undefined }, matchTransitLine({ ...base, lineMatch: undefined }, lines));
  const day = (route: TimelineRoute, meters: number, next = at(35.0105, 135.02)): DayEntry[] => [
    place('home', at(35, 135)),
    { kind: 'route', route },
    walk(meters),
    place('museum', next),
  ];

  it('is checked for a change, though a line was matched', () => {
    expect(matched.transitLine).toBe('East Line');
    expect(needsChangeLookup(matched, surroundingsOf(day(matched, 60), 'ride'))).toBe(true);
    expect(needsChangeLookup({ ...matched, lineMatch: { ...matched.lineMatch!, pickedByUser: true } })).toBe(false);
  });

  it('is left alone when a walk explains the rest', () => {
    const near = ride([...path.slice(0, 3), at(35.001, 135.02)], { distanceMeters: 2000, lineMatch: undefined });
    const fine = recordLineMatch(near, matchTransitLine(near, lines));
    expect(needsChangeLookup(fine, surroundingsOf(day(fine, 1050), 'ride'))).toBe(false);
    expect(needsChangeLookup(fine, surroundingsOf(day(fine, 60), 'ride'))).toBe(true);
  });

  it('keeps its line and asks, then splits when the user says so', () => {
    const around = surroundingsOf(day(matched, 60), 'ride');
    const match = findChanges(matched, prepareLines('SUBWAY', lines), 1, around);
    expect(match.status).toBe('choose');
    expect(match.ways?.map(wayName)).toEqual(['East Line, then North Line']);
    const asking = recordWays(trip(matched), 'ride', match);
    expect(routesOf(asking)[0].transitLine).toBe('East Line');
    expect(needsChangeLookup(routesOf(asking)[0], around)).toBe(false);

    const parts = routesOf(chooseWay(asking, 'ride', match.ways![0].id));
    expect(parts.map((p) => p.transitLine)).toEqual(['East Line', 'North Line']);
    expect(parts[1].transitStops?.at(-1)?.name).toBe('N1');
    // Putting it back gives the GPS line, not the single line's track
    const [back] = routesOf(putBackRide(chooseWay(asking, 'ride', match.ways![0].id), 'ride'));
    expect(back.path).toEqual(path);
    expect(back.transitLine).toBeUndefined();
  });

  it('uses a GPS point that went further than the recorded end', () => {
    const over = ride([...path, at(35.0098, 135.0201), at(35.0035, 135.02)], { distanceMeters: 2600, lineMatch: undefined });
    const one = recordLineMatch(over, matchTransitLine(over, lines));
    expect(one.transitLine).toBe('East Line');
    expect(needsChangeLookup(one)).toBe(true);
    expect(findChanges(one, prepareLines('SUBWAY', lines), 1).ways?.map(wayName)).toEqual(['East Line, then North Line']);
  });

  it('does not suggest changing between services on the same track, or going past and back', () => {
    const express = line('Airport Express', [
      ['W', 35, 134.98],
      ['Home', 35, 135],
      ['Cross', 35, 135.02],
      ['E4', 35, 135.04],
    ]);
    const outward = line('Branch', [
      ['Home', 35, 135],
      ['W', 35, 134.98],
    ]);
    const route = ride([at(35, 135), at(35, 135.01), at(35, 135.02), at(35, 135.03)]);
    expect(findChanges(route, prepareLines('SUBWAY', [...EAST, ...express, ...outward]), 1, {}, true).status).toBe('none');
  });
});

describe('middlePoints', () => {
  it('picks points no line from either end explains', () => {
    const points = middlePoints(ride(VIA_CROSS), prepareLines('SUBWAY', EAST));
    expect(points.length).toBeGreaterThan(0);
    for (const p of points) expect(p.lat).toBeGreaterThan(35.004);
  });

  it('has nothing to ask about without a trail', () => {
    expect(middlePoints(ride(ENDS_ONLY), [])).toEqual([]);
  });
});

describe('choosing and putting back', () => {
  const lines = [...EAST, ...NORTH, ...WEST, ...TOP];
  const waiting = (id: string) => {
    const route = ride(ENDS_ONLY, { id });
    return { ...route, lineMatch: find(route, lines) };
  };

  it('uses the way picked, for the same trip on other days too', () => {
    const t = trip(waiting('a'), waiting('b'));
    const way = routesOf(t)[0].lineMatch!.ways!.find((w) => wayName(w).startsWith('West'))!;
    const parts = routesOf(chooseWay(t, 'a', way.id));
    expect(parts.map((p) => p.transitLine)).toEqual(['West Line', 'Top Line', 'West Line', 'Top Line']);
    expect(new Set(parts.map((p) => p.id)).size).toBe(4);
  });

  it('does not ask again about a line named in the way picked, but keeps the others on offer', () => {
    const express = line('Airport Express', [
      ['Home', 35, 135],
      ['Cross', 35, 135.02],
      ['E4', 35, 135.04],
    ]);
    const route = ride(ENDS_ONLY);
    const match = find(route, [...EAST, ...express, ...NORTH]);
    const way = match.ways![0];
    const parts = routesOf(chooseWay(recordWays(trip(route), 'ride', match), 'ride', way.id));
    expect(parts.map((p) => p.lineMatch?.status)).toEqual(['matched', 'matched']);
    expect(parts.map((p) => p.transitLine).join(', then ')).toBe(wayName(way));
    expect(parts[0].lineMatch?.candidates).toHaveLength(2);
  });

  it('can switch to another way afterwards', () => {
    const t = trip(waiting('a'));
    const [first, second] = routesOf(t)[0].lineMatch!.ways!;
    const switched = routesOf(chooseWay(chooseWay(t, 'a', first.id), 'a', second.id));
    expect(switched.map((p) => p.transitLine).join(', then ')).toBe(wayName(second));
  });

  it('puts the recorded ride back and does not ask again', () => {
    const route = ride(VIA_CROSS, { note: 'Packed!' });
    const t = trip(route);
    const after = recordWays(t, 'ride', find(route, lines));
    expect(routesOf(after).map((p) => p.note)).toEqual(['Packed!', undefined]);
    const back = putBackRide(after, 'ride');
    expect(routesOf(back)).toEqual([{ ...route, lineMatch: { status: 'none', candidates: [], dismissed: true } }]);
    expect(needsChangeLookup(routesOf(back)[0])).toBe(false);
  });

  it("leaves the day's totals as they were", () => {
    const route = ride(VIA_CROSS);
    const t = trip(route);
    expect(recordWays(t, 'ride', find(route, lines)).days[0].stats).toEqual(t.days[0].stats);
  });
});
