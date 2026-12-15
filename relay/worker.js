/**
 * Photo relay for WanderSketch (Cloudflare Worker).
 *
 * Google Photos Picker downloads need a sign-in token, but Google's image server does not let
 * web pages send one. This passes a single photo from Google to the app. It stores and logs
 * nothing, only answers the app's own site, and only ever contacts Google's image server.
 */
const ALLOWED_ORIGINS = new Set(['https://minizekrom.github.io', 'http://localhost:5173']);
const MAX_REDIRECTS = 3;

function googleImageUrl(value, base) {
  try {
    const url = new URL(value, base);
    const ok = url.protocol === 'https:' && url.hostname.endsWith('.googleusercontent.com');
    return ok ? url.href : null;
  } catch {
    return null;
  }
}

async function fetchPhoto(startUrl, authorization) {
  let url = startUrl;
  for (let i = 0; url && i <= MAX_REDIRECTS; i++) {
    // Follow redirects by hand so the token can never reach another host
    const res = await fetch(url, { headers: { Authorization: authorization }, redirect: 'manual' });
    if (res.status < 300 || res.status >= 400) return res;
    url = googleImageUrl(res.headers.get('Location'), url);
  }
  return null;
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin');
    if (!ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });

    const cors = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store' };
    const fail = (status) => new Response(null, { status, headers: cors });

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '86400',
        },
      });
    }
    if (request.method !== 'POST') return fail(405);

    const authorization = request.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) return fail(401);

    const body = await request.json().catch(() => null);
    const url = typeof body?.url === 'string' ? googleImageUrl(body.url) : null;
    if (!url) return fail(400);

    const photo = await fetchPhoto(url, authorization).catch(() => null);
    if (!photo) return fail(502);
    if (!photo.ok) return fail(photo.status);

    const type = photo.headers.get('Content-Type') ?? '';
    if (!type.startsWith('image/')) return fail(502);
    return new Response(photo.body, { headers: { ...cors, 'Content-Type': type } });
  },
};
