/* global self */
// Web push handling, loaded into the generated service worker with importScripts.
self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const url = data.url || '/';
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title || 'PetCare', {
        body: data.body || '',
        tag: data.tag,
        icon: '/icon-192.png',
        data: { url },
      }),
      // Tell every open page, so it can refresh what the push is about (SPEC-petcare-003 5.9.3).
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
        for (const client of windows)
          client.postMessage({ type: 'petcare:push', tag: data.tag || '', url });
      }),
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  const tag = event.notification.tag || '';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        // No navigate(): it reloads the page and rejects for a window this worker does not control.
        // The page moves itself in-app when it gets the message.
        if ('focus' in client)
          // Post even if focus() is refused or the window just closed.
          return client
            .focus()
            .catch(() => undefined)
            .then(() => client.postMessage({ type: 'petcare:open', tag, url }));
      }
      return self.clients.openWindow(url);
    }),
  );
});
