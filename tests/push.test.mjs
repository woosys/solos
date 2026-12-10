import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const temp = mkdtempSync(join(tmpdir(), "solos-push-"));
process.env.SOLOS_DATA_DIR = temp;
const { app } = await import("../server/index.mjs");
const { db } = await import("../server/db.mjs");
const { morningMessage, notice, tick } = await import("../server/push.mjs");
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = "http://127.0.0.1:" + server.address().port;
const call = async (path, method = "GET", body) => {
  const r = await fetch(base + "/api" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json() };
};
const item = (o) => ({
  id: Math.random().toString(36),
  title: "x",
  kind: "task",
  status: "todo",
  priority: "normal",
  area_id: "career",
  due_date: null,
  start_at: null,
  end_at: null,
  start_date: null,
  end_date: null,
  next_check: null,
  links: [],
  created_at: "",
  updated_at: "",
  ...o,
});

test("아침 요약은 밀린 것·오늘·확인할 것·1주 뒤 마감을 담고, 없으면 보내지 않는다", () => {
  assert.equal(
    morningMessage([item({ due_date: "2026-11-20" })], "2026-11-01"),
    null,
  );
  const m = morningMessage(
    [
      item({ title: "밀림", due_date: "2026-10-30" }),
      item({ title: "오늘 마감", due_date: "2026-11-01" }),
      item({ title: "랩미팅", kind: "event", start_date: "2026-11-01" }),
      item({ title: "대출", kind: "watch", next_check: "2026-11-01" }),
      item({ title: "정처기 접수", due_date: "2026-11-08" }),
      item({ title: "끝난 것", due_date: "2026-11-08", status: "done" }),
    ],
    "2026-11-01",
  );
  assert.equal(m.title, "밀린 것 1 · 오늘 할 일 1 · 일정 1 · 확인할 것 1");
  assert.equal(
    m.body,
    "· 밀림\n· 오늘 마감\n· 랩미팅\n🔔 1주 뒤 마감: 정처기 접수",
  );
});

test("아침 시각부터 3시간 안에 하루 한 번만 보낸다", async () => {
  await call("/tasks", "POST", { title: "오늘 일", due_date: "2026-11-02" });
  const sent = [];
  const send = async (m) => sent.push(m);
  assert.equal(await tick(new Date(2026, 10, 2, 7, 59), send), null);
  assert.ok(await tick(new Date(2026, 10, 2, 8, 0), send));
  assert.equal(await tick(new Date(2026, 10, 2, 8, 30), send), null);
  assert.equal(sent.length, 1);
  assert.equal(await tick(new Date(2026, 10, 3, 23, 0), send), null);
  assert.equal((await call("/push", "PATCH", { morning: "7:00" })).status, 400);
  assert.equal(
    (await call("/push", "PATCH", { morning: "07:30" })).data.morning,
    "07:30",
  );
  assert.ok(await tick(new Date(2026, 10, 4, 7, 45), send));
});

test("구독 정보를 검사하고 저장·삭제한다", async () => {
  const { data } = await call("/push");
  assert.match(data.key, /^[A-Za-z0-9_-]{80,}$/);
  assert.equal(
    (
      await call("/push/subscribe", "POST", {
        endpoint: "http://x",
        keys: { p256dh: "a", auth: "b" },
      })
    ).status,
    400,
  );
  const sub = {
    endpoint: "https://push.example/abc",
    keys: { p256dh: "p", auth: "a" },
  };
  assert.equal((await call("/push/subscribe", "POST", sub)).data.devices, 1);
  assert.equal((await call("/push/subscribe", "POST", sub)).data.devices, 1);
  assert.equal(
    (await call("/push/unsubscribe", "POST", { endpoint: sub.endpoint })).data
      .devices,
    0,
  );
});

test("AI 알림: 제목·본문을 그대로 보내고, 잘못된 값과 기기 없음은 거절한다", async () => {
  assert.equal(
    (await call("/push/notice", "POST", { title: "x" })).status,
    409,
  );
  db.prepare("INSERT INTO push_subscriptions VALUES(?,?,?,?)").run(
    "https://push.example/n",
    "p",
    "a",
    "",
  );
  for (const b of [
    {},
    { title: " " },
    { title: "x".repeat(101) },
    { title: "x", body: "y".repeat(601) },
  ])
    assert.equal((await call("/push/notice", "POST", b)).status, 400);
  const got = [];
  const send = async (m, o) => (
    got.push({ ...m, ttl: o?.ttl }),
    { sent: 1, removed: 0 }
  );
  const r = await notice(
    { title: " 실험 끝 ", body: "결과: 0.93\n다음 단계" },
    send,
  );
  await notice({ title: "또" }, send);
  assert.deepEqual(r, { devices: 1, sent: 1, removed: 0 });
  assert.deepEqual(
    [got[0].title, got[0].body, got[0].url, got[1].body],
    ["실험 끝", "결과: 0.93\n다음 단계", "/#/today", ""],
  );
  assert.match(got[0].tag, /^notice-/);
  assert.equal(got[0].ttl, 28 * 24 * 3600);
  db.prepare("DELETE FROM push_subscriptions").run();
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(temp, { recursive: true, force: true });
});
