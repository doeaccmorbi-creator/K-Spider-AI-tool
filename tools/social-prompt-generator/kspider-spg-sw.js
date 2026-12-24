/* K Spider AI — Social Prompt Generator · Service Worker (offline + installable app) */
const VER = 'kspider-spg-v2';
const PAGE = './kspider-social-prompt-generator.html';
const CORE = ['./', PAGE, './app-launch.html', './kspider-spg.webmanifest', './kspider-spg-icon-192.png', './kspider-spg-icon-512.png', './kspider-spg-icon-maskable-512.png', './kspider-spg-icon-180.png'];
const OFFLINE = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title><body style="font-family:system-ui;background:#0a0812;color:#f0edf8;text-align:center;padding:12vh 20px"><h1>You are offline</h1><p>Please connect to the internet and reopen K Spider AI.</p></body>';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VER).then(c => Promise.allSettled(CORE.map(u => c.add(u)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.indexOf('kspider-spg-') === 0 && k !== VER).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;                         // Google Sheets, fonts, analytics, ads: always network
  const scope = new URL(self.registration.scope).pathname;
  if (url.pathname.indexOf(scope) !== 0) return;                      // only files of this tool folder

  const isPage = req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') > -1;
  if (isPage) {                                                       // network first -> always fresh, cache as offline backup
    e.respondWith(fetch(req).then(r => {
      if (r && r.ok && r.type === 'basic') { const c = r.clone(); caches.open(VER).then(ca => ca.put(req, c)); }
      return r;
    }).catch(() => caches.match(req).then(r => r || caches.match(PAGE)).then(r => r || new Response(OFFLINE, {headers: {'Content-Type': 'text/html; charset=utf-8'}}))));
    return;
  }
  e.respondWith(caches.match(req).then(hit => {                       // static files: cache first, refresh in background
    const net = fetch(req).then(r => { if (r && r.ok) { const c = r.clone(); caches.open(VER).then(ca => ca.put(req, c)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
