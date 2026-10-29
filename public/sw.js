// SLOU service worker: class reminders. The push arrives empty; the text comes
// from the app's API with the client's own session.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let msg = { title: "SLOU", body: "Tienes una clase pronto.", url: "/cuenta?tab=clases" };
    try {
      const res = await fetch("/api/me/reminder", { credentials: "include" });
      if (res.ok) msg = await res.json();
    } catch { /* offline: the generic text still shows */ }
    await self.registration.showNotification(msg.title, { body: msg.body, icon: "/icon-192.png", badge: "/icon-192.png", data: { url: msg.url } });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const here = open.find((c) => new URL(c.url).origin === self.location.origin);
    if (here) { await here.focus(); return here.navigate(url); }
    return self.clients.openWindow(url);
  })());
});
