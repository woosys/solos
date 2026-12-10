import webpush from "web-push";
import { db, now } from "./db.mjs";
import { addDays, dateKey, todaySections } from "../src/lib.ts";

// 웹 푸시. 아침 요약 한 통에 오늘·밀린 것·확인할 것·1주 뒤 마감을 담는다.
const getMeta = (k) =>
  db.prepare("SELECT value FROM meta WHERE key=?").get(k)?.value;
const setMeta = (k, v) =>
  db
    .prepare(
      "INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )
    .run(k, v);

export function vapid() {
  let v = getMeta("vapid");
  if (!v) {
    v = JSON.stringify(webpush.generateVAPIDKeys());
    setMeta("vapid", v);
  }
  return JSON.parse(v);
}
export const pushSettings = () => ({
  morning: getMeta("push_morning") || "08:00",
  devices: db.prepare("SELECT count(*) AS n FROM push_subscriptions").get().n,
  key: vapid().publicKey,
});
export function setMorning(x) {
  if (typeof x !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(x))
    throw Object.assign(new Error("시각을 HH:MM으로 적어 주세요."), {
      status: 400,
    });
  setMeta("push_morning", x);
}
export function subscribe(b) {
  const ok = (s, n) => typeof s === "string" && s.length > 0 && s.length <= n;
  if (
    !b ||
    !ok(b.endpoint, 2000) ||
    !/^https:\/\//.test(b.endpoint) ||
    !ok(b.keys?.p256dh, 300) ||
    !ok(b.keys?.auth, 100)
  )
    throw Object.assign(new Error("알림 구독 정보가 올바르지 않습니다."), {
      status: 400,
    });
  db.prepare(
    "INSERT INTO push_subscriptions VALUES(?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth",
  ).run(b.endpoint, b.keys.p256dh, b.keys.auth, now());
}
export const unsubscribe = (endpoint) =>
  db.prepare("DELETE FROM push_subscriptions WHERE endpoint=?").run(endpoint);

// ttl: 폰이 꺼져 있을 때 푸시 서버가 보관하는 시간(초). 아침 요약은 늦으면 의미가 없어 6시간.
export async function sendAll(payload, { ttl = 6 * 3600 } = {}) {
  const { publicKey, privateKey } = vapid();
  const subject = process.env.SOLOS_PUBLIC_URL || "https://localhost";
  let sent = 0,
    removed = 0;
  for (const s of db.prepare("SELECT * FROM push_subscriptions").all()) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { vapidDetails: { subject, publicKey, privateKey }, TTL: ttl },
      );
      sent++;
    } catch (e) {
      // 만료된 구독은 지운다.
      if (e.statusCode === 404 || e.statusCode === 410) {
        unsubscribe(s.endpoint);
        removed++;
      } else console.error("push:", e.statusCode || "", e.body || e.message);
    }
  }
  return { sent, removed };
}

// AI가 보내는 알림. 제목과 본문을 그대로 보낸다. 같은 tag면 앞 알림을 덮으니 매번 다르게 단다.
// 늦게라도 받도록 폰이 꺼져 있으면 4주 보관한다.
export const NOTICE_TTL = 28 * 24 * 3600;
export async function notice(b, send = sendAll) {
  const bad = (m) => Object.assign(new Error(m), { status: 400 });
  if (typeof b?.title !== "string" || !b.title.trim() || b.title.length > 100)
    throw bad("알림 제목을 1~100자로 적어 주세요.");
  if (b.body != null && (typeof b.body !== "string" || b.body.length > 600))
    throw bad("알림 본문은 600자까지예요.");
  // tmux 안에서 보냈으면 누를 때 그 세션 터미널이 열린다.
  if (
    b.session != null &&
    (typeof b.session !== "string" ||
      !b.session ||
      b.session.length > 100 ||
      /[\x00-\x1f]/.test(b.session))
  )
    throw bad("세션 이름을 확인해 주세요.");
  const devices = pushSettings().devices;
  if (!devices)
    throw Object.assign(
      new Error(
        "알림 받을 기기가 없어요. 모바일 또는 브라우저의 설정 화면에서 알림을 켜 주세요.",
      ),
      { status: 409 },
    );
  const r = await send(
    {
      title: b.title.trim(),
      body: b.body?.trim() || "",
      url: b.session ? "/#/term/" + encodeURIComponent(b.session) : "/#/today",
      tag: "notice-" + Date.now(),
    },
    { ttl: NOTICE_TTL },
  );
  return { devices, ...r };
}

export function morningMessage(tasks, today) {
  const s = Object.fromEntries(
    todaySections(tasks, today).map((x) => [x.id, x.items]),
  );
  const inWeek = addDays(today, 7);
  const soon = tasks.filter(
    (t) => t.kind === "task" && t.status !== "done" && t.due_date === inWeek,
  );
  if (!s.overdue.length && !s.today.length && !s.watch.length && !soon.length)
    return null;
  const tasksToday = s.today.filter((t) => t.kind === "task").length;
  const head = [
    s.overdue.length && `밀린 것 ${s.overdue.length}`,
    `오늘 할 일 ${tasksToday} · 일정 ${s.today.length - tasksToday}`,
    s.watch.length && `확인할 것 ${s.watch.length}`,
  ].filter(Boolean);
  const lines = [...s.overdue, ...s.today]
    .slice(0, 4)
    .map((t) => "· " + t.title);
  for (const t of soon) lines.push("🔔 1주 뒤 마감: " + t.title);
  return {
    title: head.join(" · "),
    body: lines.join("\n"),
    url: "/#/today",
    tag: "morning-" + today,
  };
}

const MINUTES = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
// 1분마다 부른다. 아침 시각부터 3시간 안에 하루 한 번만 보낸다.
export async function tick(at = new Date(), send = sendAll) {
  const today = dateKey(at),
    m = at.getHours() * 60 + at.getMinutes(),
    start = MINUTES(pushSettings().morning);
  if (m < start || m >= start + 180 || getMeta("push_last_morning") === today)
    return null;
  setMeta("push_last_morning", today);
  const tasks = db
    .prepare("SELECT * FROM tasks WHERE deleted_at IS NULL")
    .all()
    .map((t) => ({ ...t, links: JSON.parse(t.links) }));
  const msg = morningMessage(tasks, today);
  if (msg) await send(msg);
  return msg;
}
