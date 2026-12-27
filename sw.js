/* Parola: keeps the app available offline. */
const CACHE = 'parola-v20';
const MUSIC = 'parola-music-v1'; // the pieces never change: each is downloaded once, when it is first played
const FILES = ['./', 'index.html', 'style.css', 'md5.js', 'piper.js', 'piper-worker.js', 'music.js', 'epub.js', 'pages.js', 'app.js', 'icons.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'fonts/regular.ttf', 'fonts/bold.ttf', 'fonts/literata-r.ttf', 'fonts/literata-b.ttf', 'fonts/merriweather-r.ttf', 'fonts/merriweather-b.ttf',
  'fonts/sourceserif-r.ttf', 'fonts/sourceserif-b.ttf', 'fonts/lexend-r.ttf', 'fonts/lexend-b.ttf'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && !k.startsWith('parola-piper') && k !== MUSIC).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (/\/music\/[^/]+\.m4a$/.test(new URL(req.url).pathname)) {
    e.respondWith(caches.open(MUSIC).then(c => c.match(req.url).then(hit => hit || fetch(req).then(r => { if (r.status === 200) c.put(req.url, r.clone()); return r; }))));
    return;
  }
  // network first for the app files so updates arrive, cache when offline
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) { const cp = r.clone(); caches.open(CACHE).then(c => c.put(req, cp)); } return r; })
    .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
