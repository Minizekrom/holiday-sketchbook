import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HolidayTrip, LatLng, TimelineRoute, TransitLineMatch } from '../../types/sketchbook';

type Lines = typeof import('../transitLines');
let lines: Lines;

const at = (lat: number, lng: number): LatLng => ({ lat, lng });
function ride(id: string, a: LatLng, b: LatLng, extra: Partial<TimelineRoute> = {}): TimelineRoute {
  return {
    id,
    mode: 'BUS',
    startTime: '2025-06-10T10:00:00',
    endTime: '2025-06-10T10:12:00',
    durationMinutes: 12,
    distanceMeters: 0,
    startCoords: a,
    endCoords: b,
    path: [a, b],
    ...extra,
  };
}
// Rides far enough apart to be different questions
const rides = (n: number) => Array.from({ length: n }, (_, i) => ride(`r${i}`, at(35 + i * 0.1, 135), at(35 + i * 0.1, 135.02)));

/** A bus line along each ride, as Overpass sends it, one block per ride in the question. */
function reply(body: string) {
  const parts = body.split('.lines out count;').slice(0, -1);
  const elements = parts.flatMap((part, i) => {
    const lat = Number(/around:680,([\d.]+),/.exec(part)![1]);
    const point = (lng: number) => ({ lat, lon: lng });
    return [
      {
        type: 'relation',
        id: 100 + i,
        tags: { type: 'route', route: 'bus', ref: `L${lat.toFixed(1)}` },
        members: [
          { type: 'node', ref: 1, role: 'stop', ...point(135) },
          { type: 'node', ref: 2, role: 'stop', ...point(135.02) },
          { type: 'way', ref: 3, role: '', geometry: [point(135), point(135.01), point(135.02)] },
        ],
      },
      { type: 'count', id: 0, tags: { total: '1' } },
    ];
  });
  return new Response(JSON.stringify({ elements }));
}

const questionOf = (init?: RequestInit) => (init?.body as URLSearchParams).get('data')!;
const silent = (init?: RequestInit) =>
  new Promise<Response>((_, reject) =>
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  );

async function run(legs: TimelineRoute[], signal?: AbortSignal, force = false) {
  const results = new Map<string, TransitLineMatch>();
  const progress: number[] = [];
  const going = lines.lookUpLines(
    legs.map((r) => ({ dayIndex: 0, routeId: r.id })),
    (l) => legs.find((r) => r.id === l.routeId),
    (l, m) => results.set(l.routeId, m),
    (done) => progress.push(done),
    signal,
    force
  );
  await vi.runAllTimersAsync();
  return { ...(await going), results, progress };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  lines = await import('../transitLines');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('lookUpLines', () => {
  it('asks about five rides at a time and gives each ride its own lines', async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => reply(questionOf(init)));
    vi.stubGlobal('fetch', fetch);
    const { results, failed, progress } = await run(rides(7));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(failed).toBe(0);
    expect(progress[progress.length - 1]).toBe(7);
    for (let i = 0; i < 7; i++) {
      expect(results.get(`r${i}`)?.candidates[0]?.line).toBe(`Bus L${(35 + i * 0.1).toFixed(1)}`);
    }
  });

  it('asks once for the same trip there, back and on another day', async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => reply(questionOf(init)));
    vi.stubGlobal('fetch', fetch);
    const there = ride('there', at(35, 135), at(35, 135.02));
    const { results } = await run([there, ride('back', at(35.0001, 135.0201), at(35, 135)), { ...there, id: 'again' }]);
    expect(results.size).toBe(3);
    expect(results.get('back')?.status).toBe('none'); // the line only runs one way here
    expect(questionOf(fetch.mock.calls[0][1]).match(/out count/g)).toHaveLength(1);

    await run([{ ...there, id: 'later' }]);
    expect(fetch).toHaveBeenCalledTimes(1);
    await run([{ ...there, id: 'forced' }], undefined, true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('asks a second server when the first is silent', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      asked.push(url);
      return asked.length === 1 ? silent(init) : Promise.resolve(reply(questionOf(init)));
    });
    const { results, failed } = await run(rides(1));
    expect(asked).toHaveLength(2);
    expect(asked[0]).not.toBe(asked[1]);
    expect(failed).toBe(0);
    expect(results.get('r0')?.status).toBe('matched');
  });

  it('gives up when every server stays silent, and says the rides were not checked', async () => {
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => silent(init));
    const { results, failed } = await run(rides(6));
    expect(failed).toBe(6);
    expect(results.size).toBe(0);
  });

  it('does not take an answer cut short for "no lines"', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ elements: [], remark: 'runtime error: Query timed out' })));
    const { results, failed } = await run(rides(2));
    expect(failed).toBe(2);
    expect(results.size).toBe(0);
  });

  it('gets the other rides through when one of them never works', async () => {
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
      questionOf(init).includes(',35.200,') ? new Response('busy', { status: 504 }) : reply(questionOf(init))
    );
    const { results, failed } = await run(rides(7));
    expect(failed).toBe(1);
    expect(results.size).toBe(6);
  });

  it('stops asking servers that do not send map data', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      asked.push(url);
      return url.includes('overpass-api.de') ? new Response('<html>') : reply(questionOf(init));
    });
    await run(rides(7));
    expect(asked.filter((u) => u.includes('overpass-api.de'))).toHaveLength(2);
  });

  it('stops at once when the user stops it', async () => {
    const stop = new AbortController();
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
      stop.abort();
      return silent(init);
    });
    const { results, failed } = await run(rides(7), stop.signal);
    expect(results.size).toBe(0);
    expect(failed).toBe(0);
  });
});

describe('lookUpChanges', () => {
  const none = { status: 'none' as const, candidates: [] };
  /** East along latitude 35, then north, then east again */
  const path = [at(35, 135), at(35, 135.01), at(35.01, 135.02), at(35.014, 135.02), at(35.02, 135.03), at(35.02, 135.04)];
  const trip3 = (id: string) => ride(id, path[0], path[path.length - 1], { mode: 'SUBWAY', path, lineMatch: none });
  const trip2 = (id: string) => ride(id, path[0], at(35.02, 135.02), { mode: 'SUBWAY', path: [...path.slice(0, 4), at(35.02, 135.02)], lineMatch: none });

  const relation = (id: number, name: string, points: LatLng[]) => ({
    type: 'relation',
    id,
    tags: { type: 'route', route: 'subway', name },
    members: [
      ...points.map((p, i) => ({ type: 'node', ref: id * 10 + i, role: 'stop', lat: p.lat, lon: p.lng })),
      { type: 'way', ref: id * 10 + 9, role: '', geometry: points.map((p) => ({ lat: p.lat, lon: p.lng })) },
    ],
  });
  const A = relation(1, 'A Line', [at(35, 135), at(35, 135.01), at(35, 135.02), at(35, 135.03)]);
  const B = relation(2, 'B Line', [at(35, 135.02), at(35.01, 135.02), at(35.02, 135.02)]);
  const C = relation(3, 'C Line', [at(35.02, 135.02), at(35.02, 135.03), at(35.02, 135.04)]);
  const answer = (...elements: unknown[]) =>
    new Response(JSON.stringify({ elements: [...elements, { type: 'count', id: 0, tags: { total: '1' } }] }));

  async function runChanges(rides: TimelineRoute[]) {
    const results = new Map<string, TransitLineMatch>();
    const going = lines.lookUpChanges(
      rides.map((r) => ({ dayIndex: 0, routeId: r.id })),
      (l) => {
        const route = rides.find((r) => r.id === l.routeId);
        return route && { route, around: {} };
      },
      (l, m) => results.set(l.routeId, m)
    );
    await vi.runAllTimersAsync();
    return { ...(await going), results };
  }

  it('asks once for two lines, also for the same trip on another day', async () => {
    const fetch = vi.fn(async (_: string, _init?: RequestInit) => answer(A, B));
    vi.stubGlobal('fetch', fetch);
    const { results, failed } = await runChanges([trip2('mon'), trip2('tue')]);
    expect(failed).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(results.get('mon')?.status).toBe('matched');
    expect(results.get('tue')?.ways?.[0].parts).toHaveLength(2);
  });

  it('asks again near the middle for a third line, sending only rounded points', async () => {
    const questions: string[] = [];
    vi.stubGlobal('fetch', async (_: string, init?: RequestInit) => {
      questions.push(questionOf(init));
      return questions.length === 1 ? answer(A, C) : answer(B);
    });
    const { results } = await runChanges([trip3('r')]);
    expect(results.get('r')?.ways?.[0].parts).toHaveLength(3);
    expect(questions).toHaveLength(2);
    for (const [, lat, lng] of questions[1].matchAll(/around:\d+,([\d.]+),([\d.]+)/g)) {
      expect([lat, lng].every((n) => n.split('.')[1].length === 3)).toBe(true);
    }
    expect(new Set([...questions[1].matchAll(/around:\d+,([\d.,]+)/g)].map((m) => m[1])).size).toBeLessThanOrEqual(2);
  });

  it('says a ride has no changes only when the servers answered', async () => {
    vi.stubGlobal('fetch', async () => answer());
    const quiet = ride('r', path[0], at(35.02, 135.02), { mode: 'SUBWAY', lineMatch: none });
    expect((await runChanges([quiet])).results.get('r')).toEqual({ ...none, changesChecked: true });

    vi.resetModules();
    lines = await import('../transitLines');
    vi.stubGlobal('fetch', async () => new Response('busy', { status: 504 }));
    const { results, failed } = await runChanges([trip2('r')]);
    expect(failed).toBe(1);
    expect(results.size).toBe(0);
  });

  it('gets to the other rides next time when the first ones keep failing', async () => {
    const far = Array.from({ length: 4 }, (_, i) =>
      ride(`r${i}`, at(35 + i, 135), at(35.02 + i, 135.02), { mode: 'SUBWAY', lineMatch: none })
    );
    vi.stubGlobal('fetch', async (_: string, init?: RequestInit) =>
      questionOf(init).includes(',38.000,') ? answer() : new Response('busy', { status: 504 })
    );
    expect((await runChanges(far)).results.size).toBe(0);
    expect((await runChanges(far)).results.has('r3')).toBe(true);
  });

  it('uses the name a ride has when the answer comes, not the one it had when asked', async () => {
    const rides = [trip3('r')];
    let asked = 0;
    vi.stubGlobal('fetch', async () => {
      if (++asked === 1) return answer(A, C);
      rides[0] = { ...rides[0], transitLine: 'Night Express' };
      return answer(B);
    });
    expect((await runChanges(rides)).results.get('r')?.status).toBe('none');
  });

  it('counts rides that fit no single line as waiting, until they are checked', () => {
    const day = (route: TimelineRoute) => ({ days: [{ entries: [{ kind: 'route', route }] }] }) as unknown as HolidayTrip;
    expect(lines.ridesNeedingChanges(day(trip2('r')))).toHaveLength(1);
    expect(lines.ridesNeedingChanges(day({ ...trip2('r'), lineMatch: { ...none, changesChecked: true } }))).toHaveLength(0);
  });
});
