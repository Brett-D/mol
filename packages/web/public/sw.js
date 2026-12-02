// MOL service worker: shows content-free push notifications and focuses the app when tapped.
// It deliberately does not cache app code, so updates always come from the server.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = { title: 'MOL', body: 'You have a new message', tag: 'mol' };
  try {
    data = { ...data, ...event.data.json() };
  } catch {}
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (wins.some((w) => w.visibilityState === 'visible')) return;
      await self.registration.showNotification(data.title, {
        body: data.body,
        tag: data.tag,
        icon: '/app-icons/mol-icon-192.png',
        badge: '/app-icons/mol-icon-64.png',
        renotify: true,
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (wins.length) return wins[0].focus();
      return self.clients.openWindow('/');
    })(),
  );
});
