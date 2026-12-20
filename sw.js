// ID service worker - lets the app install and open quickly.
// Financial data is NEVER cached: only the app files are.
const CACHE = 'id-app-v1';
const FILES = [
  './', 'index.html', 'styles.css', 'config.js', 'manifest.webmanifest',
  'app.js', 'util.js', 'ui.js', 'db.js', 'charts.js', 'exporter.js', 'txnform.js',
  'view-dashboard.js', 'view-transactions.js', 'view-categories.js', 'view-monthly.js',
  'view-dispatch.js', 'view-settings.js',
  'vendor-supabase.js', 'icon-192.png', 'icon-512.png', 'logo-header.png', 'logo-wide.jpg', 'favicon-32.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map((f) => c.add(f).catch(() => null)))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first (always the newest version when online), cache as the offline fallback.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;       // Supabase etc. go straight to the network
  e.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || (req.mode === 'navigate' ? caches.match('index.html') : undefined)))
  );
});
