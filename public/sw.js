// يخلي الموقع قابل للتثبيت كتطبيق + يستقبل الإشعارات حتى لو الموقع مقفل.
// الصفحات تروح للإنترنت دايماً، ولو النت مقطوع تطلع صفحة «بدون نت» بدل صفحة المتصفح الفاضية.
const OFF = 'amigo-off-v16';
const KEEP = ['/offline.html', '/logo.svg', '/icon-192.png', '/fonts/cairo-arabic-800.woff2', '/fonts/cairo-arabic-600.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(OFF).then(c => c.addAll(KEEP)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('amigo-off-') && k !== OFF).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  if (r.mode === 'navigate') { e.respondWith(fetch(r).catch(() => caches.match('/offline.html'))); return; }
  const u = new URL(r.url);
  if (u.origin === self.location.origin && KEEP.includes(u.pathname)) e.respondWith(fetch(r).catch(() => caches.match(u.pathname)));
});
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Amigo’s Games', body: e.data ? e.data.text() : '' }; }
  const url = typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/';
  e.waitUntil(self.registration.showNotification(String(d.title || 'Amigo’s Games').slice(0, 120), { body: String(d.body || '').slice(0, 300), icon: '/icon-192.png', badge: '/icon-192.png', dir: 'rtl', lang: 'ar', data: { url }, tag: d.tag || undefined }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (new URL(c.url).origin === self.location.origin && 'focus' in c) { c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
