import type { Song } from './model';
import { bringIn, isBlank, listSongs, localAudio, putAudio } from './storage';

/*
  Brings songs from the old address to the account, on the same device and browser.
  A page can't read what another address keeps. So Settings at the new address opens the old one in a second tab
  (#send-songs), and that tab hands its songs and recordings straight over, only ever to the new address.
  Nothing at the old address is changed.
*/
export const OLD_HOME = 'https://reins-studio.lisa-265.workers.dev';
const NEW_HOME = 'https://reins.common-echo.com';
type Parcel = { rein: 'songs'; songs: Song[] } | { rein: 'audio'; id: string; type: string; bytes: ArrayBuffer } | { rein: 'end' } | { rein: 'problem' } | { rein: 'thanks' };

/** The old address's side. */
export async function sendSongs(root: HTMLElement) {
  const say = (title: string, text: string) => {
    root.innerHTML = '<div class="app"><div class="zero-state"><strong></strong><span></span></div></div>';
    root.querySelector('strong')!.textContent = title;
    root.querySelector('span')!.textContent = text;
  };
  const home = window.opener as Window | null;
  if (!home) { say('Nothing to do here', "Start from Settings in Rein's Studio at reins.common-echo.com."); return; }
  const post = (parcel: Parcel, transfer: Transferable[] = []) => home.postMessage(parcel, NEW_HOME, transfer);
  say('Handing over your songs…', 'Keep this page open for a moment.');
  window.addEventListener('message', event => {
    if (event.origin !== NEW_HOME || event.source !== home || event.data?.rein !== 'thanks') return;
    say('All done', "Your songs are with your account now. You can close this page.");
    setTimeout(() => window.close(), 600);
  });
  try {
    const songs = (await listSongs()).filter(song => !isBlank(song));
    post({ rein: 'songs', songs });
    const ids = new Set(songs.flatMap(s => s.tracks.flatMap(t => t.clips.flatMap(c => c.type === 'audio' ? [c.audioId] : []))));
    for (const id of ids) {
      const blob = await localAudio(id);
      if (!blob) continue;
      const bytes = await blob.arrayBuffer();
      post({ rein: 'audio', id, type: blob.type, bytes }, [bytes]);
    }
    post({ rein: 'end' });
    say('Handed over', "Go back to Rein's Studio to see your songs. You can close this page.");
  } catch (err) {
    console.error(err);
    post({ rein: 'problem' });
    say("That didn't work", 'Your songs are still here, unchanged. Close this page and try again.');
  }
}

/** The new address's side. Call it straight from a tap, or the browser won't open the second tab. */
export function getSongs(): Promise<{ added: number; already: number }> {
  const tab = window.open(`${OLD_HOME}/#send-songs`, '_blank');
  if (!tab) return Promise.reject(new Error('Your browser blocked the second page. Allow pop-ups for this site, then try again.'));
  return new Promise((resolve, reject) => {
    let songs: Song[] = [], heard = Date.now(), work: Promise<unknown> = Promise.resolve();
    const finish = (settle: () => void) => { clearInterval(watch); window.removeEventListener('message', listen); settle(); };
    const listen = (event: MessageEvent<Parcel>) => {
      if (event.origin !== OLD_HOME || event.source !== tab) return;
      heard = Date.now();
      const parcel = event.data;
      if (parcel.rein === 'songs') songs = parcel.songs;
      else if (parcel.rein === 'audio') { work = work.then(() => putAudio(parcel.id, new Blob([parcel.bytes], { type: parcel.type }))); work.catch(() => {}); }
      else if (parcel.rein === 'problem') finish(() => reject(new Error("The old address couldn't hand over your songs. They're still there, unchanged.")));
      else if (parcel.rein === 'end') finish(() => {
        work.then(() => bringIn(songs)).then(result => { tab.postMessage({ rein: 'thanks' }, OLD_HOME); resolve(result); }, reject);
      });
    };
    window.addEventListener('message', listen);
    // Gives up if the page was closed early, or nothing comes for a minute while this page is in view.
    const watch = setInterval(() => {
      if (document.hidden) { heard = Date.now(); return; }
      if (Date.now() - heard > (tab.closed ? 4000 : 60_000)) finish(() => reject(new Error('Nothing came from the old address. Nothing was changed, so you can try again.')));
    }, 1000);
  });
}
