import type { Song } from './model';

const DB_NAME = 'rein-studio';
const VERSION = 1;
let dbPromise: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

async function request<T>(store: 'songs' | 'audio', mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = action(tx.objectStore(store));
    let result: T;
    req.onsuccess = () => { result = req.result; };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function listSongs(): Promise<Song[]> {
  const songs = await request<Song[]>('songs', 'readonly', store => store.getAll());
  return songs.sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function saveSong(song: Song): Promise<void> {
  await request('songs', 'readwrite', store => store.put({ ...song, updatedAt: Date.now() }));
}
export async function deleteSong(id: string): Promise<void> {
  await request('songs', 'readwrite', store => store.delete(id));
  // Keep audio blobs when deleting songs: other songs may still reference them.
}
export async function saveAudio(blob: Blob): Promise<string> {
  const id = crypto.randomUUID();
  await request('audio', 'readwrite', store => store.put(blob, id));
  return id;
}
export async function getAudio(id: string): Promise<Blob> {
  const blob = await request<Blob | undefined>('audio', 'readonly', store => store.get(id));
  if (!blob) throw new Error('This recording is missing from this device.');
  return blob;
}