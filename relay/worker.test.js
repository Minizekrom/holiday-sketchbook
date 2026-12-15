import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './worker.js';

const APP = 'https://minizekrom.github.io';
const PHOTO = 'https://lh3.googleusercontent.com/ppa/abc=w1600-h1600';

function call({ method = 'POST', origin = APP, auth = 'Bearer token', url = PHOTO, body } = {}) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (origin) headers.set('Origin', origin);
  if (auth) headers.set('Authorization', auth);
  return worker.fetch(
    new Request('https://relay.example/photo', {
      method,
      headers,
      body: method === 'POST' ? (body ?? JSON.stringify({ url })) : undefined,
    })
  );
}

function stubGoogle(...responses) {
  const mock = vi.fn();
  for (const r of responses) mock.mockResolvedValueOnce(r);
  vi.stubGlobal('fetch', mock);
  return mock;
}

const image = () => new Response('pixels', { headers: { 'Content-Type': 'image/jpeg' } });

describe('photo relay', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lets the app send a sign-in token', async () => {
    const res = await call({ method: 'OPTIONS', auth: null });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP);
    expect(res.headers.get('Access-Control-Allow-Headers')).toMatch(/authorization/i);
  });

  it('passes the photo through without caching it', async () => {
    const google = stubGoogle(image());
    const res = await call();
    expect(await res.text()).toBe('pixels');
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP);
    expect(google.mock.calls[0][0]).toBe(PHOTO);
    expect(google.mock.calls[0][1].headers.Authorization).toBe('Bearer token');
  });

  it.each([
    ['another website', { origin: 'https://evil.example' }, 403],
    ['no website', { origin: null }, 403],
    ['no sign-in token', { auth: null }, 401],
    ['another host', { url: 'https://evil.example/x' }, 400],
    ['a lookalike host', { url: 'https://googleusercontent.com.evil.example/x' }, 400],
    ['plain http', { url: 'http://lh3.googleusercontent.com/x' }, 400],
    ['a broken body', { body: 'nope' }, 400],
    ['the wrong method', { method: 'GET' }, 405],
  ])('refuses %s without contacting Google', async (_name, options, status) => {
    const google = stubGoogle(image());
    expect((await call(options)).status).toBe(status);
    expect(google).not.toHaveBeenCalled();
  });

  it('never forwards the token to a redirect outside Google', async () => {
    const google = stubGoogle(
      new Response(null, { status: 302, headers: { Location: 'https://evil.example/x' } })
    );
    expect((await call()).status).toBe(502);
    expect(google).toHaveBeenCalledTimes(1);
  });

  it('reports Google errors and refuses anything that is not an image', async () => {
    stubGoogle(new Response('no', { status: 403 }));
    expect((await call()).status).toBe(403);
    stubGoogle(new Response('<html>', { headers: { 'Content-Type': 'text/html' } }));
    expect((await call()).status).toBe(502);
  });
});
