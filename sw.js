const V = 'turunyuk-v6';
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
const WATER_ACTION = [{ action: 'add-water', title: '+ Air 250 ml' }];
const ICON = 'icons/apple-touch-icon.png', BADGE = 'icons/badge-96.png';

// Tombol "+ Air" di notifikasi: simpan ke antrean, halaman menerapkannya saat terbuka
async function addWaterFromNotification(n) {
  const c = await caches.open('turunyuk-pending');
  const r = await c.match('pending-water');
  const arr = r ? await r.json().catch(() => []) : [];
  arr.push({ ml: 250, at: Date.now() });
  await c.put('pending-water', new Response(JSON.stringify(arr)));
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  wins.forEach(w => w.postMessage({ type: 'pending-water' }));
  try {
    const s = await self.registration.pushManager.getSubscription();
    if (s) await fetch('api/water', { method: 'POST', body: JSON.stringify({ endpoint: s.endpoint }) });
  } catch (err) {}
  if (n.tag === 'turunyuk-progress') {
    // notifikasi progres ikut tertutup saat tombol diketuk, tampilkan lagi
    await self.registration.showNotification(n.title, { body: n.body, tag: n.tag, silent: true, requireInteraction: true, actions: WATER_ACTION, data: { url: './' }, icon: ICON, badge: BADGE });
  } else {
    await self.registration.showNotification('Air +250 ml tercatat', { tag: 'turunyuk-water-ack', silent: true, icon: ICON, badge: BADGE });
    await new Promise(res => setTimeout(res, 3000));
    (await self.registration.getNotifications({ tag: 'turunyuk-water-ack' })).forEach(x => x.close());
  }
}

self.addEventListener('notificationclick', e => {
  e.notification.close();
  if (e.action === 'add-water') {
    e.waitUntil(addWaterFromNotification(e.notification));
    return;
  }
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
  await Promise.all(msgs.map(m => self.registration.showNotification(m.title, { body: m.body, tag: m.tag, renotify: !m.silent, silent: !!m.silent, requireInteraction: !!m.silent, data: { url: './' }, icon: ICON, badge: BADGE, ...(m.tag === 'turunyuk-progress' || m.tag === 'turunyuk-water' ? { actions: WATER_ACTION } : {}) })));
})()));
