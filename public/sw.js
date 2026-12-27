const CACHE = 'rein-studio-v18';
const BASE = new URL('./', self.registration.scope);
const local = path => new URL(path, BASE).toString();
const essentials = ['','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png','effects-dynamics.js','piano/C2.mp3','piano/C3.mp3','piano/C4.mp3','piano/C5.mp3','piano/C6.mp3'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(essentials.map(local));
    // Keep the new instrument library playable when this installed studio is
    // opened offline. These URLs are relative to the artifact, not the domain.
    try {
      const manifestUrl = local('samples/manifest.json');
      await cache.add(manifestUrl);
      const manifest = await (await cache.match(manifestUrl)).json();
      const files = [
        ...Object.values(manifest.samplePaths).flatMap(roots => Object.values(roots)),
        ...Object.values(manifest.drums),
      ];
      await Promise.all(files.map(async path => {
        try { await cache.add(local(path.replace(/^\//, ''))); } catch { /* optional sample */ }
      }));
    } catch { /* piano and previously cached sounds still work offline */ }
    // Cache the hashed production JS/CSS referenced by this version's HTML.
    const html = await (await cache.match(local(''))).text();
    const assets = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map(match => new URL(match[1], BASE).toString())
      .filter(url => url.startsWith(BASE.origin) && !url.includes('/api/'));
    await Promise.all(assets.map(async url => {
      try { await cache.add(url); } catch { /* optional resources */ }
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys()).filter(key => key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== BASE.origin) return;
  // Song saving and Cloudflare's sign-in always go straight to the network, and are never kept here.
  if (/^\/(api|cdn-cgi)\//.test(new URL(event.request.url).pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // A cached HTML shell can otherwise keep a phone on the old app indefinitely.
    // Hashed bundles are immutable; every other resource checks the network first.
    const url = new URL(event.request.url);
    const hashedAsset = /\/assets\/[^/]+-[\w-]+\.(?:js|css)$/.test(url.pathname);
    if (hashedAsset) {
      const saved = await cache.match(event.request);
      if (saved) return saved;
    }
    try {
      const response = await fetch(event.request, { cache: 'no-store' });
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    } catch {
      const saved = await cache.match(event.request);
      if (saved) return saved;
      if (event.request.mode === 'navigate') {
        const shell = await cache.match(local(''));
        if (shell) return shell;
      }
      return Response.error();
    }
  })());
});