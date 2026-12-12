const CACHE = 'neon-path-v1';
const FILES = [
  '/Nv-game-2/',
  '/Nv-game-2/index.html',
  '/Nv-game-2/melody.html',
  '/Nv-game-2/manifest.json'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
});

self.addEventListener('fetch', e => {
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
