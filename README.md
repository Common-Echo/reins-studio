# Rein's Studio

A music mixer for Rein: multi-track recorder with real instrument sounds
(piano, guitars, bass, violin, flute, sax, trumpet, harp, bells, drums).
It runs in the browser and saves songs on the device. At reins.common-echo.com songs also
follow the person's sign-in to any device.

Live at https://reins-studio.lisa-265.workers.dev (Cloudflare Worker `reins-studio`).

## How changes go live

Cloudflare is connected to this repository. Every push to `main` builds the
app (`pnpm run build`) and deploys the `dist` folder with `npx wrangler deploy`,
using `wrangler.jsonc`. Keep the Worker name `reins-studio` so the address,
and Rein's saved songs on her phone, stay the same.

## Working on it

```
pnpm install
pnpm run dev      # local preview
pnpm run build    # production build into dist/
```

Instrument sample credits and licenses: `public/samples/ATTRIBUTION.txt`
and `public/piano/ATTRIBUTION.txt`.

Built with AI assistance. Originally made in Replit, moved here in December 2026.

Last test of automatic deploys: December 13, 2026.

## Songs that follow the sign-in (reins.common-echo.com only)

- `worker/songs.js` keeps songs and recordings in the D1 database `reins-studio` (binding `STUDIO_DB`, made by
  the first deploy). Every person has their own space: Lisa's addresses share one, anyone else's is their email.
  If someone's sign-in email changes, their rows need moving to the new one (the `space` column).
- `src/studio/storage.ts` keeps everything on the device first, one store per person, so the studio works with no signal.
  `src/studio/sync.ts` sends and fetches. If a song was changed in two places at once, both versions are kept.
- Songs made on a device before this are offered once ("Songs already on this device"). That older store,
  `rein-studio`, is never changed, so going back to commit 82f2859 brings the studio back exactly as it was.
- Settings > "Bring songs from the old address" copies songs from reins-studio.lisa-265.workers.dev in the same
  browser (`src/studio/bring.ts`). Nothing changes at the old address.
- Room: the free Cloudflare plan allows 500 MB for this database, about 6 hours of recordings. When it's nearly full,
  songs still save and new recordings stay on their device, and the studio says so. Recordings no song
  has used for 30 days are cleared.

## Sign-in
At reins.common-echo.com the app opens only after a Cloudflare Access sign-in, for Lisa and the
emails in `APP_ACCESS.reins` in `wrangler.jsonc` (`worker/index.js` checks it). The
reins-studio.lisa-265.workers.dev address works as before, because Rein's saved songs live there.
