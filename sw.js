const V = 'turunyuk-v5';
const CORE = ['turunyuk.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.startsWith('/api/')) return;
  const OK = ['cdn.tailwindcss.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
  if (url.origin !== location.origin && !OK.includes(url.hostname)) return; // API AI tidak disentuh
  if (req.mode === 'navigate' || url.pathname.endsWith('.html')) {
    e.respondWith(fetch(req).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(req, c)); return r; })
      .catch(() => caches.match(req).then(m => m || caches.match('turunyuk.html'))));
    return;
  }
  e.respondWith(caches.match(req).then(m => {
    const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) { const c = r.clone(); caches.open(V).then(x => x.put(req, c)); } return r; }).catch(() => m);
    return m || net;
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list =>
      list.length ? list[0].focus() : self.clients.openWindow('./')
    )
  );
});

self.addEventListener('push', e => e.waitUntil((async () => {
  let msgs = [];
  try {
    const s = await self.registration.pushManager.getSubscription();
    const r = await fetch('api/pending', { method: 'POST', body: JSON.stringify({ endpoint: s.endpoint }) });
    if (r.ok) msgs = await r.json();
  } catch (err) {}
  if (!msgs.length) msgs = [{ title: 'Turun Yuk', body: 'Ada pengingat untukmu.', tag: 'turunyuk-reminder' }];
  await Promise.all(msgs.map(m => self.registration.showNotification(m.title, { body: m.body, tag: m.tag, renotify: !m.silent, silent: !!m.silent, requireInteraction: !!m.silent, data: { url: './' }, icon: 'icons/apple-touch-icon.png', badge: 'icons/badge-96.png' })));
})()));
