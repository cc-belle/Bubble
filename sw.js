self.addEventListener("install", (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) =>
  e.waitUntil(
    self.registration.showNotification("Bubble ♡", {
      body: "You have a new message.",
      tag: "bubble-chat",
      icon: "./icon.png",
    }),
  ),
);
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      const url = self.registration.scope;
      const open = (
        await clients.matchAll({ type: "window", includeUncontrolled: true })
      ).find((w) => w.url.startsWith(url));
      if (open) return open.focus();
      return clients.openWindow(url);
    })(),
  );
});
