import type { Song } from './model';

/*
  Where songs are kept on this device.

  - At the old address (reins-studio.lisa-265.workers.dev) nothing changed: one store, "rein-studio", on this device only.
  - At reins.common-echo.com songs follow the sign-in (sync.ts sends and fetches them). Each person who signs in on
    this device has their own store, "rein-studio-<account>", so everything still opens and saves with no signal.
    Songs made here before that are in the first store. It is only ever read, never changed (except when the account
    isn't known yet and can't be asked for: then the studio works from it exactly as before).
*/
export const SHARED = location.hostname === 'reins.common-echo.com';
const BEFORE = 'rein-studio';
const ACCOUNT = 'rein-account';

/** What this device knows about one song: v = the number of the last shared change it saw, dirty = something to send. */
export type SyncRow = { id: string; v: number; rev: number; dirty: boolean; gone?: boolean; starter?: boolean };
type Store = 'songs' | 'audio' | 'sync' | 'meta';

const opened = new Map<string, Promise<IDBDatabase>>();
let current = BEFORE;
export const hasAccount = () => current !== BEFORE;
export const account = () => localStorage.getItem(ACCOUNT);
export function useAccount(id: string) {
  localStorage.setItem(ACCOUNT, id);
  current = `${BEFORE}-${id}`;
}

function database(name: string): Promise<IDBDatabase> {
  let db = opened.get(name);
  if (!db) {
    db = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const made = request.result;
        if (!made.objectStoreNames.contains('songs')) made.createObjectStore('songs', { keyPath: 'id' });
        if (!made.objectStoreNames.contains('audio')) made.createObjectStore('audio');
        if (name !== BEFORE) {
          made.createObjectStore('sync', { keyPath: 'id' });
          made.createObjectStore('meta');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { opened.delete(name); reject(request.error); };
    });
    opened.set(name, db);
  }
  return db;
}

type Stores = Record<Store, IDBObjectStore>;
/** One all-or-nothing step. `work` may only wait on the requests it makes here (through `ask`). */
async function step<T>(name: string, stores: Store[], mode: IDBTransactionMode, work: (s: Stores) => Promise<T> | T): Promise<T> {
  const db = await database(name);
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result: T;
    let failed: unknown;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(failed ?? tx.error);
    tx.onabort = () => reject(failed ?? tx.error);
    const open = Object.fromEntries(stores.map(s => [s, tx.objectStore(s)])) as Stores;
    Promise.resolve(work(open)).then(value => { result = value; }, error => { failed = error; try { tx.abort(); } catch { reject(error); } });
  });
}
const ask = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Same thing in, same text out, whatever order it was put together in. */
export function canon(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canon).join(',')}]`;
  if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>;
    return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
/** The same music, whenever it was last saved. */
export const sameSong = (a: Song, b: Song) => canon({ ...a, updatedAt: 0 }) === canon({ ...b, updatedAt: 0 });
/** A song nobody has done anything with yet. */
export const isBlank = (song: Song) => !song.tracks.length && ['My first song', 'Untitled song'].includes(song.name.trim());
export const copyName = (name: string) => `${name.replace(/( \(copy\))+$/, '') || 'Untitled song'} (copy)`;

// Tells the rest of the studio (and other open tabs) that a song was saved here.
let onSaved: (id: string) => void = () => {};
export const whenSaved = (listener: (id: string) => void) => { onSaved = listener; };

export async function listSongs(): Promise<Song[]> {
  const songs = await step<Song[]>(current, ['songs'], 'readonly', s => ask(s.songs.getAll()));
  return songs.sort((a, b) => b.updatedAt - a.updatedAt);
}
export const readSong = (id: string) => step<Song | undefined>(current, ['songs'], 'readonly', s => ask(s.songs.get(id)));

const fresh = (id: string): SyncRow => ({ id, v: 0, rev: 0, dirty: false });
export async function saveSong(song: Song): Promise<void> {
  const next = { ...song, updatedAt: Date.now() };
  if (!hasAccount()) { await step(current, ['songs'], 'readwrite', s => { s.songs.put(next); }); return; }
  await step(current, ['songs', 'sync'], 'readwrite', async s => {
    const old: Song | undefined = await ask(s.songs.get(song.id));
    const row: SyncRow = await ask(s.sync.get(song.id)) ?? fresh(song.id);
    if (!old || !sameSong(old, song)) {
      s.sync.put({ ...row, rev: row.rev + 1, dirty: true, gone: false, starter: false });
    }
    s.songs.put(next);
  });
  onSaved(song.id);
}
/** The empty song a new studio opens with. It stays on this device until something is done with it. */
export async function saveStarter(song: Song): Promise<void> {
  if (!hasAccount()) return saveSong(song);
  await step(current, ['songs', 'sync'], 'readwrite', s => { s.songs.put(song); s.sync.put({ ...fresh(song.id), starter: true }); });
}
export async function deleteSong(id: string): Promise<void> {
  // Keep audio blobs when deleting songs: other songs may still reference them.
  if (!hasAccount()) { await step(current, ['songs'], 'readwrite', s => { s.songs.delete(id); }); return; }
  await step(current, ['songs', 'sync'], 'readwrite', async s => {
    const row: SyncRow = await ask(s.sync.get(id)) ?? fresh(id);
    s.songs.delete(id);
    if (row.starter) s.sync.delete(id);
    else s.sync.put({ ...row, rev: row.rev + 1, dirty: true, gone: true });
  });
  onSaved(id);
}

export async function saveAudio(blob: Blob): Promise<string> {
  const id = crypto.randomUUID();
  await putAudio(id, blob);
  return id;
}
export const putAudio = (id: string, blob: Blob) => step<void>(current, ['audio'], 'readwrite', s => { s.audio.put(blob, id); });
/** The recording if it is on this device, songs from before included. */
export async function localAudio(id: string): Promise<Blob | undefined> {
  const blob = await step<Blob | undefined>(current, ['audio'], 'readonly', s => ask(s.audio.get(id)));
  if (blob || !hasAccount()) return blob;
  return step<Blob | undefined>(BEFORE, ['audio'], 'readonly', s => ask(s.audio.get(id)));
}
export async function localAudioIds(): Promise<Set<string>> {
  const keys = (name: string) => step<IDBValidKey[]>(name, ['audio'], 'readonly', s => ask(s.audio.getAllKeys()));
  return new Set([...await keys(current), ...(hasAccount() ? await keys(BEFORE) : [])].map(String));
}
let fetchAudio: ((id: string) => Promise<Blob>) | undefined;
export const whenAudioMissing = (get: (id: string) => Promise<Blob>) => { fetchAudio = get; };
export async function getAudio(id: string): Promise<Blob> {
  const blob = await localAudio(id);
  if (blob) return blob;
  if (hasAccount() && fetchAudio) return fetchAudio(id);
  throw new Error('This recording is missing from this device.');
}

// ---------- used by sync.ts ----------
export const readMeta = <T>(key: string) => step<T | undefined>(current, ['meta'], 'readonly', s => ask(s.meta.get(key)));
export const writeMeta = (key: string, value: unknown) => step<void>(current, ['meta'], 'readwrite', s => { s.meta.put(value, key); });
export const syncRows = () => step<SyncRow[]>(current, ['sync'], 'readonly', s => ask(s.sync.getAll()));
export const changeRows = (work: (songs: IDBObjectStore, sync: IDBObjectStore, get: typeof ask) => Promise<boolean>) =>
  step<boolean>(current, ['songs', 'sync'], 'readwrite', s => work(s.songs, s.sync, ask));

// ---------- songs from before ----------
/** Songs made at this address before they followed the sign-in. Empty ones don't count. */
export async function songsFromBefore(): Promise<Song[]> {
  const songs = await step<Song[]>(BEFORE, ['songs'], 'readonly', s => ask(s.songs.getAll()));
  return songs.filter(song => !isBlank(song));
}
/** Adds songs without touching any that are here already. One with the same id but other music comes in as a copy. */
export async function bringIn(songs: Song[]): Promise<{ added: number; already: number }> {
  let added = 0, already = 0;
  for (const song of songs) {
    const isNew = await changeRows(async (all, sync, get) => {
      const here: Song | undefined = await get(all.get(song.id));
      if (here && sameSong(here, song)) return false;
      const row: SyncRow | undefined = await get(sync.get(song.id));
      let id = song.id, name = song.name;
      if (here || row) {
        const others: Song[] = await get(all.getAll());
        name = copyName(song.name);
        if (others.some(other => sameSong({ ...other, id: '', name: '' }, { ...song, id: '', name: '' }))) return false;
        id = crypto.randomUUID();
      }
      all.put({ ...song, id, name });
      sync.put({ ...fresh(id), rev: 1, dirty: true });
      return true;
    });
    if (isNew) added++; else already++;
  }
  if (added) onSaved('');
  return { added, already };
}
