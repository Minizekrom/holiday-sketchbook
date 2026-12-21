import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LatLng, TimelineRoute, TransitLineMatch } from '../../types/sketchbook';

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
