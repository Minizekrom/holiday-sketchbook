import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HolidayTrip, SketchPhoto } from '../../types/sketchbook';
import { connectDrive, type DriveFile } from '../driveApi';
import { listOnlineTrips, openOnlineTrip, saveTripOnline } from '../onlineTrips';

const store = vi.hoisted(() => ({ blobs: new Map<string, Blob>(), room: Infinity }));
vi.mock('../storage', () => ({
  getPhotoBlob: async (id: string) => store.blobs.get(id),
  storedPhotoIds: async (ids: string[]) => new Set(ids.filter((id) => store.blobs.has(id))),
  savePhotoBlobs: async (blobs: Record<string, Blob>) => {
    for (const [id, blob] of Object.entries(blobs)) {
      if (store.blobs.size >= store.room) throw new DOMException('full', 'QuotaExceededError');
      store.blobs.set(id, blob);
    }
  },
  deletePhotoBlobs: async (ids: string[]) => ids.forEach((id) => store.blobs.delete(id)),
}));

type Stored = DriveFile & { data?: Blob; mimeType?: string };

/** A small stand-in for Google Drive that keeps files in memory. */
class FakeDrive {
  files = new Map<string, Stored>();
  uploads: string[] = [];
  /** Answers given before the real one, by call number */
  failures: Array<() => Response> = [];
  onUpload?: (name: string) => void;
  goodToken = 'tok';
  private count = 0;
  private sessions = new Map<string, { id?: string; details: Partial<Stored> }>();

  private put(id: string | undefined, details: Partial<Stored>, data?: Blob): Response {
    const key = id ?? `file-${++this.count}`;
    const before = this.files.get(key);
    if (id && details.parents) return new Response(null, { status: 403 });
    const file = {
      ...before,
      ...details,
      appProperties: { ...before?.appProperties, ...details.appProperties },
      id: key,
      modifiedTime: new Date(Date.UTC(2026, 0, 1) + ++this.count * 1000).toISOString(),
      data: data ?? before?.data,
    } as Stored;
    this.files.set(key, file);
    return Response.json({ ...file, data: undefined });
  }

  fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    init.signal?.throwIfAborted();
    const url = new URL(input);
    const method = init.method ?? 'GET';
    if (url.pathname === '/session') {
      const failure = this.failures.shift();
      if (failure) return failure();
      const { id, details } = this.sessions.get(url.search)!;
      return this.put(id, details, init.body as Blob);
    }
    if (new Headers(init.headers).get('Authorization') !== `Bearer ${this.goodToken}`) {
      return new Response(null, { status: 401 });
    }
    const failure = this.failures.shift();
    if (failure) return failure();

    const id = url.pathname.split('/files/')[1];
    if (url.pathname.startsWith('/upload/')) {
      if (url.searchParams.get('uploadType') === 'resumable') {
        const details = JSON.parse(String(init.body)) as Partial<Stored>;
        this.uploads.push(details.name!);
        const key = `?s=${this.sessions.size}`;
        this.sessions.set(key, { id, details });
        return new Response(null, {
          headers: { Location: `https://www.googleapis.com/session${key}` },
        });
      }
      const boundary = new Headers(init.headers).get('Content-Type')!.split('boundary=')[1];
      const [, first, second] = (await (init.body as Blob).text()).split(`--${boundary}`);
      const bodyOf = (part: string) => part.slice(part.indexOf('\r\n\r\n') + 4, -2);
      const details = JSON.parse(bodyOf(first)) as Partial<Stored>;
      this.uploads.push(details.name!);
      this.onUpload?.(details.name!);
      return this.put(id, details, new Blob([bodyOf(second)], { type: details.mimeType }));
    }
    if (method !== 'GET') return this.put(id, JSON.parse(String(init.body)) as Partial<Stored>);
    if (id) {
      const file = this.files.get(id);
      if (!file) return new Response(null, { status: 404 });
      if (url.searchParams.get('alt') === 'media') return new Response(file.data);
      return Response.json({ ...file, data: undefined });
    }

    const q = url.searchParams.get('q')!;
    const labels = [...q.matchAll(/key='([^']+)' and value='([^']+)'/g)];
    const parent = /'([^']+)' in parents/.exec(q)?.[1];
    const files = [...this.files.values()]
      .filter((f) => labels.every(([, key, value]) => f.appProperties?.[key] === value))
      .filter((f) => !parent || f.parents?.includes(parent))
      .filter((f) => !f.trashed)
      .sort((a, b) => b.modifiedTime!.localeCompare(a.modifiedTime!));
    // Two to a page, to check that every page is read
    const from = Number(url.searchParams.get('pageToken') ?? 0);
    return Response.json({
      files: files.slice(from, from + 2).map((f) => ({ ...f, data: undefined })),
      nextPageToken: from + 2 < files.length ? String(from + 2) : undefined,
    });
  };

  byKind = (kind: string) =>
    [...this.files.values()].filter((f) => f.appProperties?.kind === kind);
}

const photo = (id: string): SketchPhoto => ({
  id,
  fileName: `${id}.jpg`,
  source: 'upload',
  mimeType: 'image/jpeg',
  tiltDeg: 1,
});

const trip = (ids = ['a', 'b', 'c']): HolidayTrip => ({
  id: 'trip-1',
  title: 'Tokyo',
  dateStart: '2025-06-10',
  dateEnd: '2025-06-12',
  createdAt: 'x',
  updatedAt: 'x',
  days: [],
  photos: Object.fromEntries(ids.map((id) => [id, photo(id)])),
});

describe('trips in Google Drive', () => {
  let google: FakeDrive;
  const connect = (signal?: AbortSignal) =>
    connectDrive({ getToken: async () => google.goodToken, signal, retryMs: 1 });

  const save = async (t: HolidayTrip, replaceSaveId?: string) => {
    const result = await saveTripOnline(connect(), t, { replaceSaveId });
    if (result.status !== 'saved') throw new Error('expected a save');
    return { ...t, online: result.online };
  };

  beforeEach(() => {
    google = new FakeDrive();
    vi.stubGlobal('fetch', google.fetch);
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    store.blobs.clear();
    store.room = Infinity;
    for (const id of ['a', 'b', 'c']) {
      store.blobs.set(id, new Blob([`photo ${id}`], { type: 'image/jpeg' }));
    }
  });

  it('opens on another computer with the same ids, notes and photos', async () => {
    const saved = await save({ ...trip(), subtitle: 'With Mum' });
    store.blobs.clear();

    const [listed] = await listOnlineTrips(connect());
    expect(listed).toMatchObject({
      tripId: 'trip-1',
      title: 'Tokyo',
      dateStart: '2025-06-10',
      photoCount: 3,
      saveId: saved.online.saveId,
    });
    const opened = (await openOnlineTrip(connect(), listed.fileId))!;
    expect(opened.trip).toEqual({ ...trip(), subtitle: 'With Mum', online: saved.online });
    expect(opened.missingCount).toBe(0);
    expect(await store.blobs.get('b')!.text()).toBe('photo b');
    expect(store.blobs.get('b')!.type).toBe('image/jpeg');
  });

  it('sends only new photos the next time, into the same folder', async () => {
    const saved = await save(trip(['a', 'b']));
    google.uploads = [];
    await save({ ...saved, title: 'Tokyo 2025', photos: trip().photos });
    expect(google.uploads).toEqual(['c.jpg', 'Tokyo 2025.wandersketch.json']);
    expect(google.byKind('trip-file')).toHaveLength(1);
    expect(google.byKind('trip-folder').map((f) => f.name)).toEqual(['Tokyo 2025']);
    expect(google.byKind('home')).toHaveLength(1);
  });

  it('does not save over a newer copy from another computer unless told to', async () => {
    const here = await save(trip());
    const there = await save({ ...here, subtitle: 'From the laptop' });
    localStorage.setItem('wandersketch-sending:trip-1', here.online.saveId);

    const result = await saveTripOnline(connect(), here);
    expect(result).toMatchObject({
      status: 'conflict',
      theirs: { saveId: there.online.saveId },
    });
    expect((await openOnlineTrip(connect(), here.online.fileId))!.trip.subtitle).toBe(
      'From the laptop'
    );

    await save({ ...here, subtitle: 'From work' }, there.online.saveId);
    expect((await openOnlineTrip(connect(), here.online.fileId))!.trip.subtitle).toBe('From work');
  });

  it('notices another computer saving while the photos are being sent', async () => {
    const here = await save(trip(['a']));
    google.onUpload = (name) => {
      if (name !== 'b.jpg') return;
      google.onUpload = undefined;
      const file = google.files.get(here.online.fileId)!;
      file.appProperties = { ...file.appProperties, saveId: 'theirs' };
    };
    const result = await saveTripOnline(connect(), { ...here, photos: trip().photos });
    expect(result).toMatchObject({ status: 'conflict', theirs: { saveId: 'theirs' } });
  });

  it('carries on where a stopped save left off', async () => {
    const stop = new AbortController();
    google.onUpload = () => stop.abort();
    await expect(saveTripOnline(connect(stop.signal), trip())).rejects.toThrow();
    expect(await listOnlineTrips(connect())).toEqual([]);

    const sentBefore = google.byKind('photo').length;
    expect(sentBefore).toBeGreaterThan(0);
    google.onUpload = undefined;
    google.uploads = [];
    await save(trip());
    expect(google.uploads).toHaveLength(3 - sentBefore + 1);
    expect(google.byKind('trip-folder')).toHaveLength(1);
  });

  it('starts a new copy when the old one was put in the bin', async () => {
    const saved = await save(trip());
    for (const file of google.files.values()) file.trashed = true;
    const again = await save(saved);
    expect(again.online.fileId).not.toBe(saved.online.fileId);
    expect(await listOnlineTrips(connect())).toHaveLength(1);
  });

  it('tries again when Google is busy, and asks for a new sign-in when it ran out', async () => {
    google.failures = [
      () => new Response(null, { status: 503 }),
      () =>
        Response.json(
          { error: { errors: [{ reason: 'userRateLimitExceeded' }] } },
          { status: 403 }
        ),
    ];
    const asked: Array<string | undefined> = [];
    const drive = connectDrive({
      getToken: async (rejected) => {
        asked.push(rejected);
        return rejected ? 'tok' : 'old';
      },
      retryMs: 1,
    });
    expect((await saveTripOnline(drive, trip())).status).toBe('saved');
    expect(asked).toContain('old');
  });

  it('knows its own save when the reply got lost', async () => {
    const here = await save(trip());
    const realFetch = google.fetch;
    const stop = new AbortController();
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const res = await realFetch(input, init);
      if (init?.method !== 'PATCH') return res;
      stop.abort();
      throw new TypeError('Failed to fetch');
    });
    await expect(
      saveTripOnline(connect(stop.signal), { ...here, subtitle: 'One' })
    ).rejects.toThrow();
    vi.stubGlobal('fetch', realFetch);
    const result = await saveTripOnline(connect(), { ...here, subtitle: 'Two' });
    expect(result.status).toBe('saved');
  });

  it('still finds the photos and folder after files were moved in Drive', async () => {
    const saved = await save(trip());
    const [home] = google.byKind('home');
    google.files.get(saved.online.fileId)!.parents = [home.id];
    google.byKind('photo')[0].parents = [home.id];
    google.uploads = [];
    await save({ ...saved, title: 'Renamed' });
    expect(google.uploads).toEqual(['Renamed.wandersketch.json']);
    expect(home.name).toBe('WanderSketch');
    expect(google.byKind('home')[0].name).toBe('WanderSketch');
    expect(google.byKind('trip-folder')[0].name).toBe('Renamed');
  });

  it('asks before making a whole new copy in another Google account', async () => {
    const saved = await save(trip());
    google.files.clear();
    google.uploads = [];
    expect(await saveTripOnline(connect(), saved)).toEqual({ status: 'gone' });
    expect(google.uploads).toEqual([]);
    const again = await saveTripOnline(connect(), saved, { startAgain: true });
    expect(again.status).toBe('saved');
    expect(google.byKind('photo')).toHaveLength(3);
  });

  it('does not call photos deleted when the sign-in changed to another account', async () => {
    const saved = await save(trip());
    store.blobs.clear();
    const realFetch = google.fetch;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const res = await realFetch(input, init);
      // The trip file has been read, and the next sign-in cannot see any of this
      if (input.includes('alt=media')) google.files.clear();
      return res;
    });
    await expect(openOnlineTrip(connect(), saved.online.fileId)).rejects.toThrow(/account/);
  });

  it('keeps downloaded photos when the connection is lost, to carry on from there', async () => {
    const saved = await save(trip());
    store.blobs.clear();
    const realFetch = google.fetch;
    const lostId = google.byKind('photo').find((f) => f.name === 'c.jpg')!.id;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (!input.includes(lostId)) return realFetch(input, init);
      throw new TypeError('Failed to fetch');
    });
    await expect(openOnlineTrip(connect(), saved.online.fileId)).rejects.toThrow(/connection/);
    expect([...store.blobs.keys()].sort()).toEqual(['a', 'b']);
  });

  it('downloads nothing when opening is turned down', async () => {
    const saved = await save(trip());
    store.blobs.clear();
    const opened = await openOnlineTrip(connect(), saved.online.fileId, { mayOpen: () => false });
    expect(opened).toBeUndefined();
    expect(store.blobs.size).toBe(0);
  });

  it('says so when Google Drive is full', async () => {
    google.failures = [
      () =>
        Response.json({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }, { status: 403 }),
    ];
    await expect(saveTripOnline(connect(), trip())).rejects.toThrow(/full/);
  });

  it('sends a big photo with an upload session, and starts it over when it breaks', async () => {
    store.blobs.set('a', new Blob([new Uint8Array(6 * 1024 * 1024)], { type: 'image/jpeg' }));
    const realFetch = google.fetch;
    let broken = false;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if (input.includes('/session') && !broken) {
        broken = true;
        throw new TypeError('Failed to fetch');
      }
      return realFetch(input, init);
    });
    await save(trip(['a']));
    expect(broken).toBe(true);
    const [sent] = google.byKind('photo');
    expect(sent.data!.size).toBe(6 * 1024 * 1024);
  });

  it('counts photos that are gone instead of hiding it', async () => {
    store.blobs.delete('c');
    const result = await saveTripOnline(connect(), trip());
    expect(result).toMatchObject({ status: 'saved', missingCount: 1 });

    google.files.delete(google.byKind('photo').find((f) => f.name === 'b.jpg')!.id);
    store.blobs.clear();
    const [listed] = await listOnlineTrips(connect());
    expect((await openOnlineTrip(connect(), listed.fileId))!.missingCount).toBe(2);
    expect([...store.blobs.keys()]).toEqual(['a']);
  });

  it('keeps photos already here, and removes only what it added when it fails', async () => {
    const saved = await save(trip());
    store.blobs.delete('b');
    store.blobs.delete('c');
    store.room = 2;
    await expect(openOnlineTrip(connect(), saved.online.fileId)).rejects.toThrow(/space/);
    expect([...store.blobs.keys()]).toEqual(['a']);
  });

  it('does not send pictures of the sample trip', async () => {
    const sample = trip(['a']);
    sample.photos.a.demoDataUrl = 'data:image/svg+xml,x';
    await save(sample);
    expect(google.byKind('photo')).toEqual([]);
  });
});
