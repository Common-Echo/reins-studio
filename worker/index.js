// Rein's Studio. The app itself is the built files in dist/.
// At reins.common-echo.com it opens only after a Cloudflare Access sign-in (one-time code),
// for Lisa (OWNER_EMAIL) and the emails in APP_ACCESS.reins (wrangler.jsonc).
// Songs and recordings made there follow the person's sign-in to any device (worker/songs.js).
// The old reins-studio.lisa-265.workers.dev address is left as it was, because Rein's saved songs live there.

import { songsApi } from './songs.js';

const PRIVATE_HOST = 'reins.common-echo.com';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith('/api/');
    if (url.hostname.toLowerCase() === PRIVATE_HOST) {
      const who = await signedIn(request, env);
      // The studio asks for songs in the background, so it needs a plain answer instead of a page.
      if (isApi) {
        const [status, error] = who === 'not-set-up' ? [503, 'Not set up'] : !who ? [401, 'Please sign in']
          : !owners(env).includes(who) && !allowed(env, 'reins').includes(who) ? [403, 'Not on the list'] : [];
        if (status) return new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
        // Lisa's addresses share one space. Anyone else has their own.
        return songsApi(url, request, env, owners(env).includes(who) ? 'lisa' : who);
      }
      if (who === 'not-set-up') return page(503, "Rein's Studio", 'This app is still being set up. Check back soon.');
      if (!who) return page(403, "Rein's Studio", 'Please sign in to open this app.');
      if (!owners(env).includes(who) && !allowed(env, 'reins').includes(who)) {
        return page(403, "Rein's Studio", 'This app is private. Ask Lisa if you should have it.');
      }
      const res = await env.ASSETS.fetch(request);
      const out = new Response(res.body, res);
      out.headers.set('Cache-Control', 'private, no-store');
      out.headers.set('X-Robots-Tag', 'noindex, nofollow');
      return out;
    }
    if (isApi) return new Response('{"error":"Not found"}', { status: 404, headers: { 'content-type': 'application/json' } });
    return env.ASSETS.fetch(request);
  },
};

function page(status, title, text) {
  const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:18px/1.5 system-ui,sans-serif;background:#F2FAF5;color:#13211A;text-align:center;padding:24px}h1{color:#0D7A3C;font-size:28px;margin:0 0 8px}</style></head><body><div><h1>${esc(title)}</h1><p>${esc(text)}</p></div></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}

function allowed(env, key) {
  let map = env.APP_ACCESS || {};
  if (typeof map === 'string') { try { map = JSON.parse(map); } catch { map = {}; } }
  const list = map && Array.isArray(map[key]) ? map[key] : [];
  return list.map((e) => String(e).trim().toLowerCase()).filter(Boolean);
}
const owners = (env) => String(env.OWNER_EMAIL || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

// ---------- sign-in check (Cloudflare Access), same as the office app ----------
const certCache = {};
async function accessKeys(team) {
  const c = certCache[team];
  if (c && Date.now() - c.at < 3600e3) return c.keys;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error('certs ' + r.status);
  const { keys } = await r.json();
  certCache[team] = { at: Date.now(), keys };
  return keys;
}
const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
async function signedIn(request, env) {
  // TEAM_DOMAIN may list more than one team address, separated by commas. The AUD check below
  // still ties every sign-in to this one Access application.
  const teams = String(env.TEAM_DOMAIN || '').split(',').map((t) => t.trim().toLowerCase()).filter((t) => /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(t));
  const aud = env.ACCESS_AUD;
  if (!teams.length || !aud || !owners(env).length) return 'not-set-up';
  const cookie = (request.headers.get('cookie') || '').match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  const token = request.headers.get('cf-access-jwt-assertion') || (cookie && cookie[1]);
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
    if (header.alg !== 'RS256') return null;
    const team = String(claims.iss || '').replace(/^https:\/\//, '').toLowerCase();
    if (!teams.includes(team)) return null;
    const jwk = (await accessKeys(team)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
    if (!ok) return null;
    const now = Math.floor(Date.now() / 1000);
    if (!claims.exp || claims.exp < now || (claims.nbf && claims.nbf > now + 60)) return null;
    if (claims.iss !== `https://${team}`) return null;
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!auds.includes(aud)) return null;
    const email = String(claims.email || '').trim().toLowerCase();
    return email || null;
  } catch (e) {
    console.error('sign-in check failed', e && e.message);
    return null;
  }
}
