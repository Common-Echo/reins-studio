import type { Song } from './model';
import {
  SHARED, account, bringIn, changeRows, copyName, listSongs, localAudio, localAudioIds, putAudio, readMeta, readSong,
  sameSong, songsFromBefore, syncRows, useAccount, whenAudioMissing, whenSaved, writeMeta, type SyncRow,
} from './storage';

/*
  Makes songs follow the sign-in at reins.common-echo.com (worker/songs.js is the other end).
  Everything is saved on this device first (storage.ts). This part sends what changed and fetches what is new:
  a moment after each save, when the studio comes back into view or online, and every half minute while it's open.

  - A recording is sent before the song that uses it, so a song never shows up somewhere without its sound.
  - If a song was changed on two devices before they could talk, both versions are kept.
  - A change beats a delete, so nobody's work disappears under them.
  - The song that's open is never swapped while it's playing, recording or being edited.
*/
export type SyncStatus = {
  state: 'off' | 'saved' | 'working' | 'offline' | 'sign-in' | 'trouble';
  waiting: number;      // songs with something still to send
  problem?: string;     // something that can't be sent
};
/** What sync needs to know about, and do to, the song that's open. */
export type Host = {
  busy: (id: string) => boolean;                     // is this song open and in use right now?
  show: (song: Song) => void;                        // another device's version of the open song
  becameCopy: (from: string, copy: Song) => void;    // the open version now lives on as this copy
  closed: (id: string) => void;                      // the song is gone from this device
  listChanged: () => void;
  notice: (text: string) => void;
  status: (status: SyncStatus) => void;
};

const PART = 720_000; // bytes in one piece of a recording. Changing this breaks recordings that are half sent.
let host: Host | undefined;
let on = false;
let status: SyncStatus = { state: 'off', waiting: 0 };
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | undefined;
let again = false;
let fails = 0;
const sent = new Set<string>();                  // recordings known to be saved to the account
const refused = new Map<string, string>();       // recordings that can't be, and why (asked again next time the studio opens)
const tooBig = new Map<string, number>();        // songs that can't be, by version
const tabs = SHARED && 'BroadcastChannel' in window ? new BroadcastChannel('rein-studio') : undefined;

const setStatus = (next: SyncStatus) => { status = next; host?.status(next); };
class Refused extends Error { constructor(public code: number, public body: Record<string, unknown>) { super(String(body.error ?? code)); } }
class SignIn extends Error {}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`/api/${path}`, {
    signal: AbortSignal.timeout(120_000), ...init, cache: 'no-store', credentials: 'same-origin', redirect: 'manual',
    headers: { 'X-Requested-With': 'XMLHttpRequest', ...init.headers },
  });
  if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) throw new SignIn();
  if (!res.ok) throw new Refused(res.status, await res.json().catch(() => ({})));
  return res;
}
type Changes = { me: string; db: string; seq: number; songs: [string, number, boolean][]; more: boolean };
const changes = async (since: number, signal = AbortSignal.timeout(60_000)): Promise<Changes> =>
  (await api(`songs?since=${since}&t=${Date.now()}`, { signal })).json();

/**
 * Finds out whose songs to open. Returns false when songs only live on this device: at the old address, or when
 * this device has never signed in with song saving and can't reach it now.
 */
export async function openStudio(): Promise<boolean> {
  if (!SHARED) return false;
  let me = account();
  if (!me) {
    try { me = (await changes(0, AbortSignal.timeout(10_000))).me; } catch (err) {
      console.warn('Songs are staying on this device for now:', err);
      setStatus({ state: err instanceof SignIn ? 'sign-in' : navigator.onLine === false ? 'offline' : 'trouble', waiting: 0 });
      return false;
    }
  }
  useAccount(me);
  on = true;
  try { void navigator.storage?.persist?.().catch(() => {}); } catch { /* not every browser has it */ }
  return true;
}
/** Waits for the first look at the account, so a new device doesn't start with an empty studio. */
export async function firstLook(): Promise<void> {
  if (!on || await readMeta('known')) return;
  await Promise.race([run(), new Promise(resolve => setTimeout(resolve, 12_000))]);
}

export function startSync(theHost: Host): () => void {
  host = theHost;
  host.status(status);
  if (!on) return () => { host = undefined; };
  whenSaved(id => { tabs?.postMessage(id); void count(); soon(1500); });
  whenAudioMissing(download);
  const wake = () => { if (!document.hidden) { fails = 0; soon(50); } };
  const every = setInterval(() => { if (!document.hidden && !timer && !running) soon(0); }, 30_000);
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);
  if (tabs) tabs.onmessage = event => { void otherTab(String(event.data)); };
  soon(0);
  return () => {
    host = undefined;
    clearInterval(every);
    if (timer) clearTimeout(timer);
    timer = undefined;
    document.removeEventListener('visibilitychange', wake);
    window.removeEventListener('focus', wake);
    window.removeEventListener('online', wake);
  };
}
/** Sends what's waiting without delay, for when the page is being put away. */
export const sendNow = () => { if (on) soon(0); };

function soon(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = undefined; void run(); }, ms);
}
function run(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    let hold = false;
    try {
      do {
        again = false;
        hold = navigator.locks ? await navigator.locks.request('rein-studio-sync', look) : await look();
      } while (again);
      fails = 0;
      const waiting = await count(false);
      setStatus({ state: 'saved', waiting, problem: [...refused.values()][0] ?? (tooBig.size ? "One song couldn't be saved to your account, so it stays on this device." : undefined) });
      if (hold) soon(3000);
      void fillIn();
    } catch (err) {
      fails++;
      const waiting = await count(false).catch(() => status.waiting);
      if (!(err instanceof SignIn)) console.warn('Song saving will try again:', err);
      setStatus({ state: err instanceof SignIn ? 'sign-in' : err instanceof Refused ? 'trouble' : 'offline', waiting });
      if (!(err instanceof SignIn)) soon(Math.min(120_000, 4000 * 2 ** Math.min(fails, 5)));
    } finally { running = undefined; }
  })();
  return running;
}
async function count(tell = true): Promise<number> {
  const waiting = (await syncRows()).filter(r => r.dirty && tooBig.get(r.id) !== r.rev).length;
  if (tell && (status.state === 'saved' || status.state === 'working')) setStatus({ ...status, state: waiting ? 'working' : status.state, waiting });
  else if (tell) setStatus({ ...status, waiting });
  return waiting;
}
async function otherTab(id: string) {
  host?.listChanged();
  const song = id ? await readSong(id) : undefined;
  if (song && !host?.busy(id)) host?.show(song);
}

type Known = { db: string; since: number };
/** One round: fetch what's new, then send what changed. Answers whether something had to wait for the open song. */
async function look(): Promise<boolean> {
  let hold = false, changed = false;
  let known = await readMeta<Known>('known') ?? { db: '', since: 0 };
  for (;;) {
    const news = await changes(known.since);
    if (news.me !== account()) { useAccount(news.me); location.reload(); return false; } // someone else signed in on this device
    if (known.db && (known.db !== news.db || news.seq < known.since)) { await startOver(); known = { db: news.db, since: 0 }; continue; }
    for (const [id, v, gone] of news.songs) {
      const took = await take(id, v, gone);
      if (took === 'later') hold = true;
      if (took === 'took') changed = true;
    }
    known = { db: news.db, since: hold ? known.since : news.seq };
    await writeMeta('known', known);
    if (!news.more || hold) break;
  }
  if (await dropStarter()) changed = true;
  if (changed) { host?.listChanged(); tabs?.postMessage(''); }

  for (const row of (await syncRows()).filter(r => r.dirty && tooBig.get(r.id) !== r.rev)) {
    if (host && status.state !== 'working') setStatus({ ...status, state: 'working' });
    if (await send(row, known.db) === 'later') hold = true;
  }
  return hold;
}

/** One song that changed somewhere else. */
async function take(id: string, v: number, gone: boolean): Promise<'took' | 'later' | 'nothing'> {
  const row = (await syncRows()).find(r => r.id === id);
  if (row && (row.v >= v || row.dirty)) return 'nothing'; // seen it, or this device has its own changes (send() sorts those out)
  if (gone && !row) return 'nothing';
  if (gone) {
    if (host?.busy(id)) return 'later';
    const went = await changeRows(async (songs, sync, get) => {
      const now: SyncRow | undefined = await get(sync.get(id));
      if (now?.dirty) return false;
      songs.delete(id); sync.delete(id);
      return true;
    });
    if (went) host?.closed(id);
    return went ? 'took' : 'later';
  }
  const latest: { v: number; d: string | null } = await (await api(`songs/${id}?t=${Date.now()}`)).json();
  if (latest.d === null) return 'later'; // deleted in the meantime: the next look hears of it
  return await put(id, latest.v, JSON.parse(latest.d), row?.rev ?? 0) ? 'took' : 'later';
}
/** Puts another device's version here, unless this device changed the song in the meantime. */
async function put(id: string, v: number, song: Song, rev: number): Promise<boolean> {
  if (host?.busy(id)) return false;
  host?.show(song); // first on screen, so nothing can be changed in between
  return changeRows(async (songs, sync, get) => {
    const now: SyncRow | undefined = await get(sync.get(id));
    if (now && now.rev !== rev) return false;
    songs.put(song); sync.put({ id, v, rev, dirty: false });
    return true;
  });
}

/** One song this device changed. */
async function send(row: SyncRow, db: string): Promise<'sent' | 'later'> {
  const { id, rev } = row;
  const song = row.gone ? null : await readSong(id) ?? null;
  if (!row.gone && !song) return 'sent'; // nothing here to send
  if (song) await sendAudio(song);
  let v = row.v;
  for (let tries = 0; tries < 4; tries++) {
    try {
      const res = await api(`songs/${id}`, { method: 'PUT', body: JSON.stringify({ db, b: v, d: song && JSON.stringify(song) }) });
      v = (await res.json()).v;
      await settle(id, rev, v, !song);
      return 'sent';
    } catch (err) {
      if (err instanceof Refused && (err.code === 413 || err.code === 400)) { tooBig.set(id, rev); return 'later'; }
      if (!(err instanceof Refused) || err.code !== 409) throw err;
      if (err.body.startOver) { await startOver(); await writeMeta('known', { db: '', since: 0 }); again = true; return 'later'; }
      const theirs = err.body as { v: number; d: string | null };
      if (theirs.d === null) {
        if (!song) { await settle(id, rev, theirs.v, true); return 'sent'; }
        v = theirs.v; continue; // deleted somewhere else, changed here: the change stays
      }
      const latest: Song = JSON.parse(theirs.d);
      if (!song) { // deleted here, changed somewhere else: the change stays
        if (await put(id, theirs.v, latest, rev)) { host?.listChanged(); host?.notice(`“${latest.name}” was changed on another device, so it's back in your songs.`); }
        return 'later';
      }
      if (sameSong(song, latest)) { await settle(id, rev, theirs.v, false); return 'sent'; }
      return keepBoth(song, rev, latest, theirs.v);
    }
  }
  return 'later';
}
/** The last change is in. If the song changed again since, it stays on the list to send. */
const settle = (id: string, rev: number, v: number, gone: boolean) => changeRows(async (_songs, sync, get) => {
  const now: SyncRow | undefined = await get(sync.get(id));
  if (!now) return false;
  if (now.rev !== rev) sync.put({ ...now, v });
  else if (gone) sync.delete(id);
  else sync.put({ ...now, v, dirty: false });
  return true;
});
/** The song was changed here and somewhere else: the other version keeps its place, this one becomes a copy. */
async function keepBoth(mine: Song, rev: number, theirs: Song, v: number): Promise<'later'> {
  if (host?.busy(mine.id)) return 'later';
  const copy: Song = { ...mine, id: crypto.randomUUID(), name: copyName(mine.name) };
  host?.becameCopy(mine.id, copy);
  const done = await changeRows(async (songs, sync, get) => {
    songs.put(copy); sync.put({ id: copy.id, v: 0, rev: 1, dirty: true });
    const now: SyncRow | undefined = await get(sync.get(mine.id));
    if (now?.rev !== rev) return true;
    songs.put(theirs); sync.put({ id: mine.id, v, rev, dirty: false });
    return true;
  });
  if (done) {
    host?.listChanged();
    host?.notice(`“${theirs.name}” was also changed on another device. Both are in My songs, and the one from here is “${copy.name}”.`);
    again = true;
  }
  return 'later';
}
/** The account isn't the one this device remembers (say, a restored copy): send everything that's here again. */
const startOver = () => changeRows(async (_songs, sync, get) => {
  for (const row of await get(sync.getAll()) as SyncRow[]) if (!row.starter) sync.put({ ...row, v: 0, dirty: true });
  sent.clear();
  return true;
});
/** The empty song a new studio starts with goes once there are real ones. */
async function dropStarter(): Promise<boolean> {
  const rows = await syncRows();
  const starter = rows.find(r => r.starter && !r.dirty);
  if (!starter || !rows.some(r => !r.starter && !r.gone) || host?.busy(starter.id)) return false;
  const went = await changeRows(async (songs, sync, get) => {
    const now: SyncRow | undefined = await get(sync.get(starter.id));
    if (!now?.starter || now.dirty) return false;
    songs.delete(starter.id); sync.delete(starter.id);
    return true;
  });
  if (went) host?.closed(starter.id);
  return went;
}

// ---------- recordings ----------
const audioIds = (song: Song) => [...new Set(song.tracks.flatMap(t => t.clips.flatMap(c => c.type === 'audio' ? [c.audioId] : [])))];
async function sendAudio(song: Song) {
  const ids = audioIds(song).filter(id => !sent.has(id) && !refused.has(id));
  if (!ids.length) return;
  const { have }: { have: Record<string, { of: number; got: number[] }> } =
    await (await api('audio/have', { method: 'POST', body: JSON.stringify({ ids }) })).json();
  for (const id of ids) {
    const there = have[id];
    if (there && there.got.length === there.of) { sent.add(id); continue; }
    const blob = await localAudio(id);
    if (!blob) continue; // only on the device it was made on
    const parts = Math.max(1, Math.ceil(blob.size / PART));
    try {
      for (let part = 0; part < parts; part++) {
        if (there?.of === parts && there.got.includes(part)) continue;
        await api(`audio/${id}/${part}?of=${parts}&type=${encodeURIComponent(blob.type)}`, { method: 'PUT', body: await toText(blob.slice(part * PART, (part + 1) * PART)) });
      }
      sent.add(id);
    } catch (err) {
      if (!(err instanceof Refused) || ![400, 413, 507].includes(err.code)) throw err;
      refused.set(id, err.code === 507 ? `Your account is out of room for recordings, so the newest ones stay on this device.`
        : `A recording in “${song.name}” ${err.code === 413 ? 'is too big for' : "couldn't go to"} your account, so it stays on this device.`);
    }
  }
}
function toText(piece: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(piece);
  });
}
const coming = new Map<string, Promise<Blob>>();
/** Fetches a recording made on another device and keeps it here. */
function download(id: string): Promise<Blob> {
  let blob = coming.get(id);
  if (!blob) {
    blob = (async () => {
      try {
        const { parts, type }: { parts: number; type: string } = await (await api(`audio/${id}?t=${Date.now()}`)).json();
        const pieces: Uint8Array<ArrayBuffer>[] = [];
        for (let part = 0; part < parts; part++) {
          const text = await (await api(`audio/${id}/${part}`)).text();
          pieces.push(Uint8Array.from(atob(text), c => c.charCodeAt(0)));
        }
        const whole = new Blob(pieces, { type });
        await putAudio(id, whole);
        sent.add(id);
        return whole;
      } catch (err) {
        if (err instanceof Refused && err.code === 404) throw new Error('One recording is only on the device it was made on.');
        throw err instanceof SignIn ? new Error('Sign in again to get a recording made on another device.')
          : new Error('A recording made on another device needs a signal the first time you play it here.');
      }
    })().finally(() => coming.delete(id));
    coming.set(id, blob);
  }
  return blob;
}
let filling = false;
const missing = new Set<string>();
/** Fetches every recording this device doesn't have yet, newest song first, so songs also play with no signal. */
async function fillIn() {
  if (filling) return;
  filling = true;
  try {
    const here = await localAudioIds();
    for (const song of await listSongs()) for (const id of audioIds(song)) {
      if (here.has(id) || missing.has(id)) continue;
      try { await download(id); } catch (err) {
        if (!(err instanceof Error) || !err.message.startsWith('One recording')) return; // no signal: the next look carries on
        missing.add(id);
        setTimeout(() => missing.delete(id), 10 * 60_000);
      }
    }
  } catch (err) { console.warn('Some recordings are still to come:', err); } finally { filling = false; }
}

// ---------- songs from before ----------
/** Songs made on this device before they followed the sign-in, unless they've been dealt with. */
export async function olderSongs(): Promise<{ songs: Song[]; answered: boolean }> {
  if (!on) return { songs: [], answered: true };
  const taken = localStorage.getItem('rein-before-account'); // someone added them already: nobody else is asked, or shown their names
  if (taken && taken !== account()) return { songs: [], answered: true };
  const answer = await readMeta<string>('older');
  if (answer === 'added') return { songs: [], answered: true };
  return { songs: await songsFromBefore(), answered: !!answer };
}
export async function answerOlder(add: boolean): Promise<void> {
  if (add) await bringIn(await songsFromBefore());
  await writeMeta('older', add ? 'added' : 'left');
  if (add) localStorage.setItem('rein-before-account', account() ?? '');
}
