import { defineConfig } from 'vite'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export default defineConfig({
  build: { sourcemap: false },
  plugins: [{
    name: 'bill-me-offline',
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle)
      const files = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', ...assets.map(file => `/${file}`)]
      const revision = createHash('sha256')
      for (const file of ['vite.config.ts', 'index.html', 'public/_headers', 'public/manifest.webmanifest', 'public/icon.svg', 'public/icon-192.png', 'public/icon-512.png']) {
        revision.update(readFileSync(new URL(file, import.meta.url)))
      }
      for (const output of Object.values(bundle)) revision.update(output.type === 'chunk' ? output.code : output.source)
      const version = revision.digest('hex').slice(0, 16)
      this.emitFile({
        type: 'asset', fileName: 'sw.js',
        source: `
const CACHE = 'bill-me-${version}';
const FILES = ${JSON.stringify(files)};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('bill-me-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(event.request, { ignoreVary: true });
    if (cached) return cached;
    if (event.request.mode === 'navigate') return (await cache.match('/index.html')) || fetch(event.request);
    return fetch(event.request);
  }));
});
`,
      })
    },
  }],
})
