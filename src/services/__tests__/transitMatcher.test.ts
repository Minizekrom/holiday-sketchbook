import { describe, expect, it } from 'vitest';
import type { LatLng, TimelineRoute } from '../../types/sketchbook';
import {
  applyLineCandidate,
  chainWays,
  lineLabel,
  matchTransitLine,
  recordLineMatch,
  restoreOriginalLine,
  reusePick,
  type OverpassElement,
  type OverpassMember,
} from '../transitMatcher';

// A street running east along latitude 35, with a stop every 0.005° (about 450 m)
const LAT = 35;
const at = (lng: number, lat = LAT): LatLng => ({ lat, lng });
const geom = (pts: LatLng[]) => pts.map((p) => ({ lat: p.lat, lon: p.lng }));

function wayAlong(fromLng: number, toLng: number, lat = LAT): LatLng[] {
  const pts: LatLng[] = [];
  const step = fromLng < toLng ? 0.001 : -0.001;
  for (let lng = fromLng; step > 0 ? lng <= toLng + 1e-9 : lng >= toLng - 1e-9; lng += step) {
    pts.push(at(Number(lng.toFixed(6)), lat));
  }
  return pts;
}

let nextId = 1000;
function line(
  tags: Record<string, string>,
  ways: LatLng[][],
  stops: Array<{ lng: number; name: string; lat?: number }>
): OverpassElement[] {
  const stopNodes: OverpassElement[] = stops.map((s) => ({
    type: 'node',
    id: nextId++,
    tags: { name: s.name, public_transport: 'stop_position' },
  }));
  const members: OverpassMember[] = [
    ...stops.map((s, i) => ({
      type: 'node' as const,
      ref: stopNodes[i].id,
      role: 'stop',
      lat: s.lat ?? LAT,
      lon: s.lng,
    })),
    ...ways.map((w) => ({ type: 'way' as const, ref: nextId++, role: '', geometry: geom(w) })),
  ];
  return [{ type: 'relation', id: nextId++, tags: { type: 'route', ...tags }, members }, ...stopNodes];
}

const STOPS = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ lng: 135 + i * 0.005, name: `Stop ${i}` }));

function busLeg(overrides: Partial<TimelineRoute> = {}): TimelineRoute {
  return {
    id: 'r1',
    mode: 'BUS',
    startTime: '2025-06-10T10:00:00',
    endTime: '2025-06-10T10:12:00',
    durationMinutes: 12,
    distanceMeters: 1400,
    startCoords: at(135.0051, LAT + 0.0003),
    endCoords: at(135.0199, LAT - 0.0002),
    path: [at(135.0051), at(135.009, LAT + 0.0002), at(135.013, LAT - 0.0003), at(135.017), at(135.0199)],
    ...overrides,
  };
}

describe('chainWays', () => {
  it('turns round ways stored backwards so the track runs in one direction', () => {
    const track = chainWays([wayAlong(135.0, 135.01), wayAlong(135.02, 135.01), wayAlong(135.02, 135.03)]);
    expect(track[0].lng).toBeCloseTo(135.0);
    expect(track[track.length - 1].lng).toBeCloseTo(135.03);
    for (let i = 1; i < track.length; i++) expect(track[i].lng).toBeGreaterThan(track[i - 1].lng);
  });

  it('turns the first way round when the second joins its start', () => {
    const track = chainWays([wayAlong(135.01, 135.0), wayAlong(135.01, 135.02)]);
    expect(track[0].lng).toBeCloseTo(135.0);
    expect(track[track.length - 1].lng).toBeCloseTo(135.02);
  });
});

describe('lineLabel', () => {
  it('names buses by number and trims directions off long names', () => {
    expect(lineLabel({ route: 'bus', ref: '12', name: 'Bus 12: Airport => Centre' })).toBe('Bus 12');
    expect(lineLabel({ route: 'train', name: 'Yamanote Line (inner loop)', ref: 'JY' })).toBe('Yamanote Line');
    expect(lineLabel({ route: 'train', ref: 'S1', name: 'S1: Freising => München Ost' })).toBe('S1');
    expect(lineLabel({ route: 'subway', 'name:en': 'Ginza Line', name: '銀座線', ref: 'G' })).toBe('Ginza Line');
    expect(lineLabel({ route: 'subway', name: 'Osaka Metro Midosuji Line (Esaka → Nakamozu)' })).toBe(
      'Osaka Metro Midosuji Line'
    );
    expect(lineLabel({ route: 'bus', ref: '205', name: 'Bus 205 (時計回り)' })).toBe('Bus 205');
  });
});

describe('matchTransitLine', () => {
  it('finds the one bus line that fits, cuts it to the ride and lists the stops passed', () => {
    const elements = line(
      { route: 'bus', ref: '12', colour: '#E4002B', operator: 'City Buses' },
      [wayAlong(135.0, 135.015), wayAlong(135.03, 135.015)],
      STOPS
    );
    const match = matchTransitLine(busLeg(), elements);
    expect(match.status).toBe('matched');
    const [c] = match.candidates;
    expect(c.line).toBe('Bus 12');
    expect(c.color).toBe('#E4002B');
    expect(c.operator).toBe('City Buses');
    expect(c.stops.map((s) => s.name)).toEqual(['Stop 1', 'Stop 2', 'Stop 3', 'Stop 4']);
    expect(c.path[0].lng).toBeCloseTo(135.005, 4);
    expect(c.path[c.path.length - 1].lng).toBeCloseTo(135.02, 4);
    expect(c.path.every((p) => p.lat === LAT)).toBe(true);
  });

  it('skips the same line running the other way', () => {
    const elements = line({ route: 'bus', ref: '12' }, [wayAlong(135.03, 135.0)], [...STOPS].reverse());
    expect(matchTransitLine(busLeg(), elements).status).toBe('none');
  });

  it('asks when two lines share the street', () => {
    const elements = [
      ...line({ route: 'bus', ref: '12' }, [wayAlong(135.0, 135.03)], STOPS),
      ...line({ route: 'bus', ref: '15' }, [wayAlong(135.0, 135.03)], STOPS),
    ];
    const match = matchTransitLine(busLeg(), elements);
    expect(match.status).toBe('choose');
    expect(match.candidates.map((c) => c.line).sort()).toEqual(['Bus 12', 'Bus 15']);
  });

  it('picks the line the trail follows when another only shares the ends', () => {
    // Bus 40 detours 0.004° (about 440 m) north between the same two stops
    const detour = [wayAlong(135.0, 135.007), wayAlong(135.007, 135.018, LAT + 0.004), wayAlong(135.018, 135.03)];
    const elements = [
      ...line({ route: 'bus', ref: '12' }, [wayAlong(135.0, 135.03)], STOPS),
      ...line({ route: 'bus', ref: '40' }, detour, [
        STOPS[0],
        STOPS[1],
        { lng: 135.012, name: 'Hill Stop', lat: LAT + 0.004 },
        STOPS[4],
        STOPS[5],
      ]),
    ];
    const match = matchTransitLine(busLeg(), elements);
    expect(match.status).toBe('matched');
    expect(match.candidates[0].line).toBe('Bus 12');
  });

  it('finds nothing when the trail is nowhere near the line', () => {
    const elements = line({ route: 'bus', ref: '12' }, [wayAlong(135.0, 135.03)], STOPS);
    const leg = busLeg({ path: [at(135.0051), at(135.01, LAT + 0.01), at(135.015, LAT + 0.01), at(135.0199)] });
    expect(matchTransitLine(leg, elements).status).toBe('none');
  });

  it('still finds the line with one GPS point far out, or a start 500 m from the stop', () => {
    const elements = line({ route: 'bus', ref: '12' }, [wayAlong(135.0, 135.03)], STOPS);
    const spike = busLeg({
      path: [at(135.0051), at(135.007), at(135.009), at(135.012, LAT + 0.045), at(135.015), at(135.017), at(135.0199)],
    });
    expect(matchTransitLine(spike, elements).status).toBe('matched');
    expect(matchTransitLine(busLeg({ startCoords: at(135.0051, LAT + 0.0045) }), elements).status).toBe('matched');
  });

  it('prefers the kind of line the Timeline named, and keeps the other on offer', () => {
    const elements = [
      ...line({ route: 'train', name: 'Through Express' }, [wayAlong(135.0, 135.03)], STOPS),
      ...line({ route: 'subway', name: 'Karasuma Line' }, [wayAlong(135.0, 135.03)], STOPS),
    ];
    const match = matchTransitLine(busLeg({ mode: 'SUBWAY' }), elements);
    expect(match.status).toBe('matched');
    expect(match.candidates.map((c) => c.line)).toEqual(['Karasuma Line', 'Through Express']);
    expect(match.chosenOsmId).toBe(match.candidates[0].osmId);
  });

  it('prefers the line that stops where the ride ended over an express on the same street', () => {
    const elements = [
      ...line({ route: 'bus', ref: 'X1' }, [wayAlong(135.0, 135.03)], [STOPS[0], STOPS[1], STOPS[5]]),
      ...line({ route: 'bus', ref: '12' }, [wayAlong(135.0, 135.03)], STOPS),
    ];
    const match = matchTransitLine(busLeg(), elements);
    expect(match.status).toBe('matched');
    expect(match.candidates.find((c) => c.osmId === match.chosenOsmId)?.line).toBe('Bus 12');
  });

  it('ignores lines of another kind', () => {
    const elements = line({ route: 'train', ref: 'S1' }, [wayAlong(135.0, 135.03)], STOPS);
    expect(matchTransitLine(busLeg(), elements).status).toBe('none');
  });

  it('keeps to the line name the Timeline already gave', () => {
    const elements = [
      ...line({ route: 'bus', ref: '12' }, [wayAlong(135.0, 135.03)], STOPS),
      ...line({ route: 'bus', ref: '15' }, [wayAlong(135.0, 135.03)], STOPS),
    ];
    const match = matchTransitLine(busLeg({ transitLine: 'Bus 15' }), elements);
    expect(match.status).toBe('matched');
    expect(match.candidates[0].line).toBe('Bus 15');
    expect(matchTransitLine(busLeg({ transitLine: '99' }), elements).status).toBe('none');
    expect(matchTransitLine(busLeg({ transitLine: 'City Bus 12 (to the zoo)' }), elements).candidates[0]?.line).toBe('Bus 12');
    // A longer official name still fits, but a different number never does
    const karasuma = line(
      { route: 'subway', name: 'Kyoto Municipal Subway Karasuma Line' },
      [wayAlong(135.0, 135.03)],
      STOPS
    );
    const subwayLeg = busLeg({ mode: 'SUBWAY', transitLine: 'Karasuma Subway Line (K11 → K09)' });
    expect(matchTransitLine(subwayLeg, karasuma).status).toBe('matched');
    // "Bus 1" must not count as part of "Bus 12"
    const bus1 = line({ route: 'bus', ref: '1' }, [wayAlong(135.0, 135.03)], STOPS);
    expect(matchTransitLine(busLeg({ transitLine: 'Bus 12' }), bus1).status).toBe('none');
  });
});

describe('lines mapped without stops', () => {
  it('come after a line on the same track that is known to stop there', () => {
    const elements = [
      ...line({ route: 'bus', ref: 'X1' }, [wayAlong(135.0, 135.03)], []),
      ...line({ route: 'bus', ref: '12' }, [wayAlong(135.0, 135.03)], STOPS),
    ];
    const match = matchTransitLine(busLeg({ startCoords: at(135.0052), endCoords: at(135.0198) }), elements);
    expect(match.candidates.map((c) => c.line)).toEqual(['Bus 12', 'Bus X1']);
  });
});

describe('services passing through', () => {
  it('come after the line itself, which is mapped with fewer pieces of track', () => {
    const pieces = Array.from({ length: 60 }, (_, i) => wayAlong(135.03 + i * 0.002, 135.032 + i * 0.002));
    const elements = [
      ...line({ route: 'bus', ref: 'Through' }, [wayAlong(135.0, 135.03), ...pieces], STOPS),
      ...line({ route: 'bus', ref: 'Local' }, [wayAlong(135.0, 135.03)], STOPS),
    ];
    expect(matchTransitLine(busLeg(), elements).candidates.map((c) => c.line)).toEqual(['Bus Local', 'Bus Through']);
  });
});

describe('loop lines', () => {
  it('follows a loop line past the point where it starts and ends', () => {
    // A square loop: east along 35.000, north, west along 35.010, south back to the start
    const loopWays = [
      wayAlong(135.0, 135.02),
      [at(135.02), at(135.02, 35.005), at(135.02, 35.01)],
      wayAlong(135.02, 135.0, 35.01),
      [at(135.0, 35.01), at(135.0, 35.005), at(135.0)],
    ];
    const loopStops = [
      { lng: 135.0, name: 'Depot' },
      { lng: 135.01, name: 'South' },
      { lng: 135.02, name: 'East' },
      { lng: 135.01, lat: 35.01, name: 'North' },
      { lng: 135.0, lat: 35.005, name: 'West' },
      { lng: 135.0, name: 'Depot' },
    ];
    const elements = line({ route: 'bus', ref: '205' }, loopWays, loopStops);
    // Ridden from North, round past the Depot, to South
    const leg = busLeg({
      startCoords: at(135.0101, 35.0101),
      endCoords: at(135.0099, 34.9999),
      path: [at(135.0101, 35.0101), at(135.0, 35.007), at(135.0, 35.002), at(135.005), at(135.0099, 34.9999)],
      distanceMeters: 3000,
    });
    const match = matchTransitLine(leg, elements);
    expect(match.status).toBe('matched');
    expect(match.candidates[0].stops.map((s) => s.name)).toEqual(['North', 'West', 'Depot', 'South']);
  });
});

describe('applying and undoing a line', () => {
  const elements = [
    ...line({ route: 'bus', ref: '12', colour: '#E4002B' }, [wayAlong(135.0, 135.03)], STOPS),
    ...line({ route: 'bus', ref: '15', colour: '#0055AA' }, [wayAlong(135.0, 135.03)], STOPS),
  ];

  it('waits for a choice, then switches lines and puts the GPS line back', () => {
    const leg = busLeg();
    const waiting = recordLineMatch(leg, matchTransitLine(leg, elements));
    expect(waiting.lineMatch?.status).toBe('choose');
    expect(waiting.path).toBe(leg.path);

    const [first, second] = waiting.lineMatch!.candidates;
    const picked = applyLineCandidate(waiting, waiting.lineMatch!, first.osmId);
    expect(picked.transitLine).toBe(first.line);
    expect(picked.lineMatch?.status).toBe('matched');

    const switched = applyLineCandidate(picked, picked.lineMatch!, second.osmId);
    expect(switched.transitLine).toBe(second.line);
    expect(switched.transitColor).toBe(second.color);

    const undone = restoreOriginalLine(switched);
    expect(undone.path).toEqual(leg.path);
    expect(undone.transitLine).toBeUndefined();
    expect(undone.transitColor).toBeUndefined();
    expect(undone.lineMatch?.status).toBe('choose');
  });
});

describe('reusing a line the user picked', () => {
  const both = (ways: LatLng[][], stops: typeof STOPS) => [
    ...line({ route: 'bus', ref: '12' }, ways, stops),
    ...line({ route: 'bus', ref: '15' }, ways, stops),
  ];
  const there = both([wayAlong(135.0, 135.03)], STOPS);
  const back = both([wayAlong(135.03, 135.0)], [...STOPS].reverse());
  const waiting = recordLineMatch(busLeg(), matchTransitLine(busLeg(), there));
  const pick = waiting.lineMatch!.candidates.find((c) => c.line === 'Bus 15')!;
  const picked = applyLineCandidate(waiting, { ...waiting.lineMatch!, pickedByUser: true }, pick.osmId);

  const homeLeg = busLeg({
    id: 'home',
    startCoords: at(135.0199),
    endCoords: at(135.0051),
    path: [...busLeg().path].reverse(),
  });
  const home = recordLineMatch(homeLeg, matchTransitLine(homeLeg, back));

  it('settles the same trip the other way, on the line going that way', () => {
    expect(home.lineMatch?.status).toBe('choose');
    const settled = reusePick(home, [picked]);
    expect(settled.transitLine).toBe('Bus 15');
    expect(settled.path[0].lng).toBeGreaterThan(settled.path[settled.path.length - 1].lng);
  });

  it('leaves other trips alone, and lines the user did not pick', () => {
    expect(reusePick({ ...home, endCoords: at(135.03) }, [picked]).lineMatch?.status).toBe('choose');
    expect(reusePick(home, [{ ...picked, lineMatch: { ...picked.lineMatch!, pickedByUser: undefined } }])).toBe(home);
  });
});
