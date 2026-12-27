// Songs that follow a sign-in (reins.common-echo.com/api/...).
// worker/index.js has already checked the sign-in and the list of who may open the studio.
//
// Everybody has their own space: Lisa's addresses share one, and anyone else's space is their email.
// Nobody is ever shown another space's songs.
//
// Each song is one row in the D1 database STUDIO_DB, with the number of its last change. A device may only
// replace a song if it saw the latest one. Otherwise it gets the latest back and sorts it out (it keeps both).
// Deleted songs stay as empty rows, so other devices hear of it.
// Recordings never change once made. They are kept in pieces, as text, because one D1 row holds 2 MB at most.

const MAX_SONG = 1_900_000;   // characters
const MAX_PIECE = 1_000_000;  // characters (the studio sends 720,000 bytes at a time = 960,000 characters)
const MAX_PIECES = 120;       // so one recording can be about 85 MB
const FULL = 470_000_000;     // the free plan's most for one database is 500 MB; the rest stays free for songs
const LIST = 1000;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const TYPE = /^(audio|video)\/[A-Za-z0-9.+-]{1,60}(;\s*codecs="?[A-Za-z0-9., -]{1,60}"?)?$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, t TEXT)',
  'CREATE TABLE IF NOT EXISTS spaces (space TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS songs (space TEXT NOT NULL, id TEXT NOT NULL, v INTEGER NOT NULL, at TEXT, d TEXT, PRIMARY KEY (space, id))',
  'CREATE INDEX IF NOT EXISTS songs_v ON songs (space, v)',
  'CREATE TABLE IF NOT EXISTS audio (space TEXT NOT NULL, id TEXT NOT NULL, part INTEGER NOT NULL, parts INTEGER NOT NULL, type TEXT, at TEXT, data TEXT NOT NULL, PRIMARY KEY (space, id, part))',
  'CREATE TABLE IF NOT EXISTS unused (space TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (space, id))',
  "INSERT OR IGNORE INTO meta (k, n, t) VALUES ('db', 0, lower(hex(randomblob(8)))), ('tidied', 0, NULL)",
];
let ready = false;
async function ensureSchema(db) {
  if (ready) return;
  await db.batch(SCHEMA.map((q) => db.prepare(q)));
  ready = true;
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
});

export async function songsApi(url, request, env, space) {
  const m = request.method;
  // Only the studio's own page may change anything. Another site can't add this header without asking first (and is told no).
  if (m !== 'GET' && m !== 'HEAD') {
    const from = request.headers.get('origin');
    const own = !from || (URL.canParse(from) && new URL(from).hostname === url.hostname);
    if (!own || request.headers.get('x-requested-with') !== 'XMLHttpRequest') return json({ error: 'Not allowed' }, 403);
  }
  const db = env.STUDIO_DB;
  if (!db) return json({ error: "Song saving isn't connected yet." }, 503);
  try {
    await ensureSchema(db);
    const [, , kind, id, part, extra] = url.pathname.split('/');
    if (extra !== undefined || (id !== undefined && !ID.test(id))) return json({ error: 'Not found' }, 404);
    if (kind === 'songs' && part === undefined) {
      if (id === undefined && m === 'GET') return json(await changes(db, url, space));
      if (id !== undefined && m === 'GET') return await getSong(db, space, id);
      if (id !== undefined && m === 'PUT') return await putSong(db, space, id, request);
    }
    if (kind === 'audio') {
      if (id === 'have' && part === undefined && m === 'POST') return await have(db, space, request);
      if (id !== undefined && part === undefined && m === 'GET') return await aboutAudio(db, space, id);
      if (part !== undefined && /^\d{1,3}$/.test(part)) {
        if (m === 'GET') return await getPiece(db, space, id, Number(part));
        if (m === 'PUT') return await putPiece(db, space, id, Number(part), url, request);
      }
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    if (e instanceof SyntaxError) return json({ error: "That couldn't be read." }, 400);
    console.error('songs', e && e.message);
    return json({ error: 'Song saving had a problem. Try again in a moment.' }, 500);
  }
}

// Which songs changed after `since`, oldest change first. The songs themselves are asked for one by one.
async function changes(db, url, space) {
  const since = Math.max(0, Math.floor(Number(url.searchParams.get('since')) || 0));
  const [meta, rows] = await db.batch([
    db.prepare("SELECT t, (SELECT n FROM spaces WHERE space = ?) AS seq FROM meta WHERE k = 'db'").bind(space),
    db.prepare('SELECT id, v, d IS NULL AS gone FROM songs WHERE space = ? AND v > ? ORDER BY v LIMIT ?').bind(space, since, LIST + 1),
  ]);
  const { t, seq } = meta.results[0];
  const more = rows.results.length > LIST;
  const songs = rows.results.slice(0, LIST).map((r) => [r.id, r.v, !!r.gone]);
  return { me: await accountId(space), db: t, seq: more ? songs[songs.length - 1][1] : seq || 0, songs, more };
}
// A short made-up name for the space, so a device can keep two people's songs apart without storing an email.
async function accountId(space) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('reins-studio:' + space));
  return [...new Uint8Array(hash)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getSong(db, space, id) {
  const row = await db.prepare('SELECT v, d FROM songs WHERE space = ? AND id = ?').bind(space, id).first();
  return row ? json({ v: row.v, d: row.d }) : json({ error: 'Not found' }, 404);
}

// Body: { db, b: the change number this device last saw (0 = never), d: the song as text, or null to delete it }.
async function putSong(db, space, id, request) {
  const text = await request.text();
  if (text.length > MAX_SONG) return json({ error: 'That song is too big.' }, 413);
  const { db: seen, b, d } = JSON.parse(text);
  if (!Number.isInteger(b) || (d !== null && typeof d !== 'string')) return json({ error: "That couldn't be saved." }, 400);
  if (d !== null) {
    const song = JSON.parse(d);
    if (!song || song.id !== id || !Array.isArray(song.tracks)) return json({ error: "That couldn't be saved." }, 400);
  }
  const here = "(SELECT t FROM meta WHERE k = 'db') = ?";
  const res = await db.batch([ // one transaction: all of it, or none
    db.prepare('INSERT OR IGNORE INTO spaces (space, n) VALUES (?, 0)').bind(space),
    db.prepare('UPDATE spaces SET n = n + 1 WHERE space = ?').bind(space),
    db.prepare(`INSERT INTO songs (space, id, v, at, d)
      SELECT ?1, ?2, n, ?3, ?4 FROM spaces WHERE space = ?1 AND ${here.replace('?', '?6')}
        AND COALESCE((SELECT v FROM songs WHERE space = ?1 AND id = ?2), 0) = ?5
      ON CONFLICT (space, id) DO UPDATE SET v = excluded.v, at = excluded.at, d = excluded.d`)
      .bind(space, id, new Date().toISOString(), d, b, String(seen)),
    db.prepare("SELECT (SELECT t FROM meta WHERE k = 'db') AS db, (SELECT n FROM meta WHERE k = 'tidied') AS tidied, s.v, s.d FROM (SELECT 1) LEFT JOIN songs s ON s.space = ? AND s.id = ?").bind(space, id),
  ]);
  const now = res[3].results[0];
  if (res[2].meta.changes) { await tidy(db, now.tidied); return json({ v: now.v }); }
  // A different database, or one that never had this song: the device starts over with what it has.
  if (now.db !== seen || now.v === null) return json({ startOver: true }, 409);
  return json({ v: now.v, d: now.d }, 409);
}

// Which pieces of these recordings are already here. Being asked about also counts as being used.
async function have(db, space, request) {
  const { ids } = await request.json();
  const list = JSON.stringify((Array.isArray(ids) ? ids : []).slice(0, 500).filter((i) => typeof i === 'string'));
  const [rows] = await db.batch([
    db.prepare('SELECT id, part, parts FROM audio WHERE space = ? AND id IN (SELECT value FROM json_each(?))').bind(space, list),
    db.prepare('DELETE FROM unused WHERE space = ? AND id IN (SELECT value FROM json_each(?))').bind(space, list),
  ]);
  const out = {};
  for (const r of rows.results) (out[r.id] ||= { of: r.parts, got: [] }).got.push(r.part);
  return json({ have: out });
}
async function aboutAudio(db, space, id) {
  const row = await db.prepare('SELECT COUNT(*) AS got, MAX(parts) AS parts, MAX(type) AS type FROM audio WHERE space = ? AND id = ?').bind(space, id).first();
  if (!row || !row.got || row.got < row.parts) return json({ error: 'Not here yet' }, 404);
  return json({ parts: row.parts, type: row.type || '' });
}
async function getPiece(db, space, id, part) {
  const row = await db.prepare('SELECT data FROM audio WHERE space = ? AND id = ? AND part = ?').bind(space, id, part).first();
  if (!row) return json({ error: 'Not found' }, 404);
  return new Response(row.data, { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' } });
}
async function putPiece(db, space, id, part, url, request) {
  const parts = Number(url.searchParams.get('of'));
  const said = url.searchParams.get('type') || '';
  const type = TYPE.test(said) ? said : ''; // only a hint; the studio works out the sound from the data
  if (!Number.isInteger(parts) || parts < 1 || part >= parts) return json({ error: "That couldn't be saved." }, 400);
  if (parts > MAX_PIECES) return json({ error: 'That recording is too big.' }, 413);
  const data = await request.text();
  if (data.length > MAX_PIECE) return json({ error: 'That recording is too big.' }, 413);
  if (!BASE64.test(data)) return json({ error: "That couldn't be saved." }, 400);
  const size = (await db.prepare('SELECT 1').run()).meta.size_after || 0;
  if (size + data.length > FULL) return json({ error: 'There is no room left for recordings.' }, 507);
  await db.prepare('INSERT OR IGNORE INTO audio (space, id, part, parts, type, at, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(space, id, part, parts, type, new Date().toISOString(), data).run();
  return json({ ok: true });
}

// Once a day: recordings that no song has used for 30 days go.
async function tidy(db, last) {
  const day = Math.floor(Date.now() / 864e5);
  if (last === day) return;
  const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const used = "SELECT s.space, t.atom FROM songs s, json_tree(s.d) t WHERE s.d IS NOT NULL AND t.key = 'audioId'";
  await db.batch([
    db.prepare("UPDATE meta SET n = ? WHERE k = 'tidied'").bind(day),
    db.prepare(`DELETE FROM unused WHERE (space, id) IN (${used})`),
    db.prepare(`INSERT OR IGNORE INTO unused (space, id, at) SELECT DISTINCT space, id, ? FROM audio WHERE at < ? AND (space, id) NOT IN (${used})`).bind(ago(0), ago(1)),
    db.prepare('DELETE FROM audio WHERE (space, id) IN (SELECT space, id FROM unused WHERE at < ?)').bind(ago(30)),
    db.prepare('DELETE FROM unused WHERE at < ?').bind(ago(30)),
  ]);
}
