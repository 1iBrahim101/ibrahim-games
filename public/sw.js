// يخلي الموقع قابل للتثبيت كتطبيق. ما يخزن شي، كل الطلبات تروح للإنترنت عادي.
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
