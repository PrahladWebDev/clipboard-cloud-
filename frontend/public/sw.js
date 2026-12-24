const CACHE_NAME = 'clipboard-cloud-v3';
const SHARED = 'shared-in';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(['/', '/manifest.json', '/icon-192.png'])).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE_NAME && key !== SHARED).map((key) => caches.delete(key)));
    await self.clients.claim();
    // The first version showed stored pages before new ones, so its open tabs
    // still run the old site. Load them again, once.
    if (keys.includes('clipboard-cloud-v1')) {
      const open = await self.clients.matchAll({ type: 'window' });
      // Not awaited: the new page waits for this worker to finish starting.
      open.forEach((client) => { client.navigate(client.url).catch(() => undefined); });
    }
  })());
});

/** Another app shared something: keep it for the page that asks where to send it. */
async function takeShare(request) {
  const form = await request.formData();
  const files = form.getAll('files').filter((f) => f instanceof File && f.size);
  const [title, text, url] = ['title', 'text', 'url'].map((name) => String(form.get(name) || '').trim());
  // Many Android apps put the link in the text and repeat it.
  const words = [text || (files.length ? '' : title), text.includes(url) ? '' : url].filter(Boolean).join('\n');
  await caches.delete(SHARED);
  const cache = await caches.open(SHARED);
  await Promise.all(files.map((file, i) => cache.put(`/shared/${i}`, new Response(file))));
  await cache.put('/shared/info', new Response(JSON.stringify({ text: words, files: files.map((f) => ({ name: f.name, type: f.type })) })));
  return Response.redirect('/share', 303);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.method === 'POST' && url.pathname === '/share') {
    event.respondWith(takeShare(request));
    return;
  }
  if (request.method !== 'GET') return;

  // Built files never change under the same name.
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) { const copy = response.clone(); caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)); }
        return response;
      }))
    );
    return;
  }
  // Pages come from the network, so updates show at once; offline, the last
  // home page seen. Addresses with a code in them are never stored.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then((response) => {
        if (response.ok && url.pathname === '/' && !url.search) { const copy = response.clone(); caches.open(CACHE_NAME).then((cache) => cache.put('/', copy)); }
        return response;
      }).catch(async () => (await caches.match('/')) || Response.error())
    );
  }
});

self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Already looking at it.
    if (open.some((c) => c.visibilityState === 'visible' && new URL(c.url).pathname === data.url)) return;
    await self.registration.showNotification(data.title || 'New item', { body: 'Open to see it.', icon: '/icon-192.png', tag: data.tag, renotify: Boolean(data.tag), data: { url: data.url || '/' } });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data.url;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const there = open.find((c) => new URL(c.url).pathname === target);
    return there ? there.focus() : self.clients.openWindow(target);
  })());
});
