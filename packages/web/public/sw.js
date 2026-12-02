// MOL service worker: shows content-free push notifications and opens the right chat when tapped.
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
      // App icon badge (number of chats with unread messages), where the platform supports it.
      if (typeof data.unread === 'number' && self.navigator.setAppBadge) {
        await (data.unread > 0 ? self.navigator.setAppBadge(data.unread) : self.navigator.clearAppBadge()).catch(() => {});
      }
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // iOS requires every push to show a notification, so only skip it when MOL is on screen.
      if (wins.some((w) => w.visibilityState === 'visible' && w.focused) && data.tag !== 'mol-test') return;
      await self.registration.showNotification(data.title, {
        body: data.body,
        tag: data.tag,
        data: { convId: data.convId || null },
        icon: '/app-icons/mol-icon-192.png',
        badge: '/app-icons/mol-icon-64.png',
        renotify: true,
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const convId = event.notification.data && event.notification.data.convId;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (wins.length) {
        const w = wins.find((x) => x.focused) || wins[0];
        if (convId) w.postMessage({ t: 'open-conv', convId });
        return w.focus();
      }
      return self.clients.openWindow(convId ? `/?conv=${encodeURIComponent(convId)}` : '/');
    })(),
  );
});
