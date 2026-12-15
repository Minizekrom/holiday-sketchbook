import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importFromGooglePhotosPicker, parseDurationMs } from '../googlePhotosPicker';
import { PHOTO_RELAY_URL } from '../../config';

const json = (data: unknown) => Response.json(data);
const item = (n: number, type = 'PHOTO') => ({
  id: `m${n}`,
  type,
  createTime: `2025-10-1${n}T09:00:00Z`,
  mediaFile: {
    baseUrl: `https://lh3.googleusercontent.com/ppa/${n}`,
    mimeType: 'image/jpeg',
    filename: `beach-${n}.jpg`,
  },
});

describe('Google Photos import', () => {
  const open = vi.fn();
  let relayStatus: Record<string, number>;
  let relayCalls: Array<{ url: string; auth: string | null }>;

  beforeEach(() => {
    relayStatus = {};
    relayCalls = [];
    open.mockReset();
    vi.stubGlobal('window', {
      open,
      google: {
        accounts: {
          oauth2: {
            initTokenClient: (c: { callback: (r: { access_token: string }) => void }) => ({
              requestAccessToken: () => c.callback({ access_token: 'tok' }),
            }),
          },
        },
      },
    });
    vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (input === PHOTO_RELAY_URL) {
        const { url } = JSON.parse(String(init.body)) as { url: string };
        relayCalls.push({ url, auth: headers.get('Authorization') });
        const status = relayStatus[url] ?? 200;
        return status === 200
          ? new Response(new Blob(['x'], { type: 'image/jpeg' }))
          : new Response(null, { status });
      }
      if (input.includes('/mediaItems')) return json({ mediaItems: [item(1), item(2), item(3, 'VIDEO')] });
      if (init.method === 'DELETE') return json({});
      if (init.method === 'POST') {
        return json({
          id: 's1',
          pickerUri: 'https://photos.google.com/picker/s1',
          pollingConfig: { pollInterval: '0.001s', timeoutIn: '60s' },
        });
      }
      return json({ id: 's1', pickerUri: '', mediaItemsSet: true });
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('downloads every picked photo through the relay and skips videos', async () => {
    const onPickerReady = vi.fn();
    const { photos, blobs, failedCount } = await importFromGooglePhotosPicker('client', {
      onPickerReady,
    });

    expect(photos.map((p) => p.fileName)).toEqual(['beach-1.jpg', 'beach-2.jpg']);
    expect(photos[0].takenAt).toBe('2025-10-11T09:00:00Z');
    expect(Object.keys(blobs)).toHaveLength(2);
    expect(failedCount).toBe(0);
    expect(relayCalls[0]).toEqual({
      url: 'https://lh3.googleusercontent.com/ppa/1=w1600-h1600',
      auth: 'Bearer tok',
    });
    expect(onPickerReady).toHaveBeenCalledWith('https://photos.google.com/picker/s1/autoclose');
  });

  it('counts photos that could not be downloaded', async () => {
    relayStatus['https://lh3.googleusercontent.com/ppa/1=w1600-h1600'] = 502;
    const { photos, failedCount } = await importFromGooglePhotosPicker('client');
    expect(photos).toHaveLength(1);
    expect(failedCount).toBe(1);
  });

  it('reads the waiting times Google sends', () => {
    expect(parseDurationMs('3.5s', 1)).toBe(3500);
    expect(parseDurationMs(undefined, 2500)).toBe(2500);
    expect(parseDurationMs('soon', 2500)).toBe(2500);
  });
});
