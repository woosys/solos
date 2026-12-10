// solos 서비스 워커. 홈 화면 앱 설치와 웹 푸시를 맡는다.
// 화면과 데이터는 캐시하지 않는다(항상 로컬 서버의 최신 상태를 본다).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(
    self.registration.showNotification(d.title || "solos", {
      body: d.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: d.tag,
      data: { url: d.url || "/#/today" },
    }),
  );
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url || "/#/today";
  e.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((list) => {
        const c = list.find((x) => "focus" in x);
        return c
          ? c.focus().then((w) => w.navigate?.(url))
          : self.clients.openWindow(url);
      }),
  );
});
