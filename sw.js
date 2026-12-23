// Linkup service worker: only used to show notifications.
// Android Chrome (and installed web apps) can't show notifications from the page itself,
// so js/notify.js asks this worker to show them. Tapping one opens or focuses the right chat.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || 'pages/chat.html', self.registration.scope).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const linkup = windows.find((client) => client.url.startsWith(self.registration.scope));
    if (linkup) {
      await linkup.focus();
      if (linkup.url !== url && 'navigate' in linkup) {
        try {
          await linkup.navigate(url);
        } catch {
          // Tab isn't controlled by this worker yet; focusing it is enough.
        }
      }
      return;
    }
    await self.clients.openWindow(url);
  })());
});
