# Rein's Studio

A music mixer for Rein: multi-track recorder with real instrument sounds
(piano, guitars, bass, violin, flute, sax, trumpet, harp, bells, drums).
It runs entirely in the browser and saves songs on the device.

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

## Sign-in
At reins.common-echo.com the app opens only after a Cloudflare Access sign-in, for Lisa and the
emails in `APP_ACCESS.reins` in `wrangler.jsonc` (`worker/index.js` checks it). The
reins-studio.lisa-265.workers.dev address works as before, because Rein's saved songs live there.
