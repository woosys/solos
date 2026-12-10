import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const temp = mkdtempSync(join(tmpdir(), "solos-gcal-"));
process.env.SOLOS_DATA_DIR = temp;
process.env.SOLOS_CONFIG_DIR = temp;
writeFileSync(join(temp, "google-token.json"), "{}");
const { app } = await import("../server/index.mjs");
const { db } = await import("../server/db.mjs");
const gcal = await import("../server/gcal.mjs");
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

// 구글 캘린더 흉내. 바뀐 순서대로 기록하고 syncToken은 그 위치다.
class FakeCalendar {
  events = new Map();
  log = [];
  n = 0;
  clock = Date.parse("2026-11-01T00:00:00Z");
  touch(e, updated) {
    e.etag = `"${this.log.length + 1}"`;
    e.updated = updated || new Date((this.clock += 1000)).toISOString();
    this.events.set(e.id, e);
    this.log.push(structuredClone(e));
    return structuredClone(e);
  }
  clean(ev) {
    for (const k of ["start", "end"])
      if (ev[k]) for (const f in ev[k]) if (ev[k][f] == null) delete ev[k][f];
    return ev;
  }
  async list(token) {
    const rows = token
      ? this.log.slice(Number(token))
      : [...this.events.values()].map((e) => structuredClone(e));
    const last = new Map(rows.map((e) => [e.id, e]));
    return {
      items: [...last.values()],
      nextSyncToken: String(this.log.length),
    };
  }
  async insert(ev) {
    return this.touch(
      this.clean({
        ...structuredClone(ev),
        id: "e" + ++this.n,
        status: "confirmed",
        organizer: { self: true },
      }),
    );
  }
  async patch(id, ev) {
    const e = this.events.get(id);
    if (!e || e.status === "cancelled")
      throw Object.assign(new Error("gone"), { code: 410 });
    return this.touch(this.clean(Object.assign(e, structuredClone(ev))));
  }
  async remove(id) {
    const e = this.events.get(id);
    if (e) this.touch(Object.assign(e, { status: "cancelled" }));
  }
  // 사람이 구글 캘린더에서 직접 하는 일
  add(ev, updated) {
    return this.touch(
      {
        status: "confirmed",
        organizer: { self: true },
        ...ev,
        id: "g" + ++this.n,
      },
      updated,
    ).id;
  }
  edit(id, f, updated) {
    return this.touch(Object.assign(this.events.get(id), f), updated);
  }
  del(id) {
    this.touch(Object.assign(this.events.get(id), { status: "cancelled" }));
  }
  get(id) {
    return this.events.get(id);
  }
  bySolos(itemId) {
    // 같은 항목으로 다시 만든 일정이 있으면 마지막 것
    return [...this.events.values()]
      .filter((e) => e.extendedProperties?.private?.solosId === itemId)
      .at(-1);
  }
}
const g = new FakeCalendar();
gcal.useApi(g);
const task = (title) =>
  db.prepare("SELECT * FROM tasks WHERE title=?").get(title);
const live = () =>
  db.prepare("SELECT count(*) AS n FROM tasks WHERE deleted_at IS NULL").get()
    .n;
const ids = {};

test("시험 실행은 바뀔 내용만 보여주고 아무것도 쓰지 않는다", async () => {
  ids.one = g.add({
    summary: "채용 마감",
    colorId: "6",
    start: { date: "2026-11-05" },
    end: { date: "2026-11-06" },
  });
  ids.range = g.add({
    summary: "해커톤 접수",
    start: { date: "2026-11-12" },
    end: { date: "2026-12-12" },
  });
  ids.timed = g.add({
    summary: "랩미팅",
    colorId: "7",
    start: { dateTime: "2026-11-04T14:00:00+09:00" },
    end: { dateTime: "2026-11-04T15:00:00+09:00" },
  });
  g.add({
    summary: "매주 운동",
    recurrence: ["RRULE:FREQ=WEEKLY"],
    start: { date: "2026-11-02" },
    end: { date: "2026-11-03" },
  });
  g.add({
    summary: "옛 일정",
    start: { date: "2023-01-01" },
    end: { date: "2023-01-02" },
  });
  g.add({
    summary: "항공편",
    eventType: "fromGmail",
    start: { date: "2026-11-20" },
    end: { date: "2026-11-21" },
  });
  await call("/tasks", "POST", {
    title: "정처기 접수",
    area_id: "career",
    due_date: "2026-11-10",
  });
  await call("/tasks", "POST", { title: "미니PC", kind: "someday" });
  const r = await gcal.dryRun();
  assert.deepEqual(r.pull, {
    create: 3,
    update: 0,
    remove: 0,
    skipped: { recurring: 1, old: 1, special: 1 },
    conflicts: 0,
  });
  assert.deepEqual(r.push, { insert: 1, patch: 0, remove: 0 });
  assert.deepEqual(r.colors, { 6: 1, 7: 1, 없음: 1 });
  assert.equal(live(), 2);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sync_log").get().n, 0);
});

test("켜면 구글 일정을 가져오고, 마감일 있는 할 일을 구글에 만든다", async () => {
  assert.equal(
    (await call("/gcal/enable", "POST", { on: true })).data.enabled,
    true,
  );
  await gcal.sync();
  const one = task("채용 마감");
  assert.deepEqual(
    [one.kind, one.area_id, one.start_date, one.end_date],
    ["event", "career", "2026-11-05", null],
  );
  const range = task("해커톤 접수");
  assert.deepEqual(
    [range.area_id, range.start_date, range.end_date],
    [null, "2026-11-12", "2026-12-11"],
  );
  const timed = task("랩미팅");
  assert.deepEqual(
    [timed.area_id, timed.start_at, timed.end_at],
    ["research", "2026-11-04T05:00:00.000Z", "2026-11-04T06:00:00.000Z"],
  );
  const ev = g.bySolos(task("정처기 접수").id);
  assert.deepEqual(
    [ev.summary, ev.colorId, ev.start, ev.end],
    ["정처기 접수", "6", { date: "2026-11-10" }, { date: "2026-11-11" }],
  );
  assert.equal(task("매주 운동"), undefined);
  assert.equal(task("옛 일정"), undefined);
  assert.equal(task("미니PC").kind, "someday");
  assert.ok(!g.bySolos(task("미니PC").id));
  // 다시 돌려도 아무것도 바뀌지 않는다(내가 보낸 변경이 되돌아와도 무시).
  const before = db
    .prepare("SELECT id,updated_at FROM tasks ORDER BY id")
    .all();
  const logBefore = g.log.length;
  await gcal.sync();
  assert.deepEqual(
    db.prepare("SELECT id,updated_at FROM tasks ORDER BY id").all(),
    before,
  );
  assert.equal(g.log.length, logBefore);
});

test("구글 화면에 보이는 색(색 번호·라벨·캘린더 기본색)을 같이 준다", async () => {
  const L = "2EFE0725-2ED1-4C92-9925-421E9CD9A84D";
  assert.equal(
    (await call("/gcal/labels", "POST", { calendar: "red", labels: {} }))
      .status,
    400,
  );
  await call("/gcal/labels", "POST", {
    calendar: "#7986CB",
    labels: { [L]: { name: "채용공고", color: "#EF6C00" } },
  });
  g.add({
    summary: "라벨 일정",
    eventLabelId: L,
    start: { date: "2026-11-07" },
    end: { date: "2026-11-08" },
  });
  await gcal.sync();
  const w = (await call("/workspace")).data.tasks;
  const color = (t) => w.find((x) => x.title === t).gcal_color;
  assert.equal(color("라벨 일정"), "#EF6C00");
  assert.equal(color("해커톤 접수"), "#7986CB");
  assert.equal(color("채용 마감"), "#F4511E");
  assert.equal(color("미니PC"), null);
});

test("한쪽에서 고치면 다른 쪽에 반영된다", async () => {
  g.edit(ids.timed, {
    summary: "랩미팅 (장소 변경)",
    start: { dateTime: "2026-11-04T16:00:00+09:00" },
    end: { dateTime: "2026-11-04T17:00:00+09:00" },
  });
  await gcal.sync();
  const t = task("랩미팅 (장소 변경)");
  assert.equal(t.start_at, "2026-11-04T07:00:00.000Z");
  await call("/tasks/" + t.id, "PATCH", { title: "랩미팅", area_id: "school" });
  await gcal.sync();
  assert.deepEqual(
    [g.get(ids.timed).summary, g.get(ids.timed).colorId],
    ["랩미팅", "5"],
  );
  // 종일 ↔ 시간 일정 바꾸기
  await call("/tasks/" + t.id, "PATCH", {
    start_at: null,
    end_at: null,
    start_date: "2026-11-06",
  });
  await gcal.sync();
  assert.deepEqual(g.get(ids.timed).start, { date: "2026-11-06" });
});

test("할 일을 끝내면 구글 제목에 ✓, 구글에서 ✓를 지우면 다시 할 일", async () => {
  const t = task("정처기 접수");
  await call("/tasks/" + t.id, "PATCH", { status: "done" });
  await gcal.sync();
  const ev = g.bySolos(t.id);
  assert.equal(ev.summary, "✓ 정처기 접수");
  g.edit(ev.id, {
    summary: "정처기 접수",
    start: { date: "2026-11-11" },
    end: { date: "2026-11-12" },
  });
  await gcal.sync();
  assert.deepEqual(
    [task("정처기 접수").status, task("정처기 접수").due_date],
    ["todo", "2026-11-11"],
  );
});

test("양쪽이 같이 고치면 나중에 고친 쪽을 따른다", async () => {
  const t = task("해커톤 접수");
  await call("/tasks/" + t.id, "PATCH", { title: "해커톤 접수 (solos)" });
  g.edit(
    ids.range,
    { summary: "해커톤 접수 (구글, 예전)" },
    "2026-01-01T00:00:00.000Z",
  );
  await gcal.sync();
  assert.equal(g.get(ids.range).summary, "해커톤 접수 (solos)");
  assert.equal(task("해커톤 접수 (solos)").title, "해커톤 접수 (solos)");
  g.edit(
    ids.range,
    { summary: "해커톤 접수 (구글, 나중)" },
    "2099-01-01T00:00:00.000Z",
  );
  await gcal.sync();
  assert.ok(task("해커톤 접수 (구글, 나중)"));
});

test("한쪽에서 지우면 다른 쪽도 지운다(solos는 휴지통)", async () => {
  g.del(ids.one);
  await gcal.sync();
  assert.ok(task("채용 마감").deleted_at);
  const t = task("해커톤 접수 (구글, 나중)");
  await call("/tasks/" + t.id, "DELETE");
  await gcal.sync();
  assert.equal(g.get(ids.range).status, "cancelled");
});

test("5개 이상 지워지면 멈추고, 확인받은 대로 한다", async () => {
  const made = [];
  for (let i = 0; i < 5; i++) {
    const r = await call("/tasks", "POST", {
      title: "대량 " + i,
      kind: "event",
      start_date: "2026-11-2" + i,
    });
    made.push(r.data.id);
  }
  await gcal.sync();
  const sent = [];
  gcal.useNotify(async (p) => sent.push(p));
  const n0 = live();
  const evs = made.map((id) => g.bySolos(id).id);
  // 구글에서 5개 삭제 → 멈춤 → 되살리기
  evs.forEach((id) => g.del(id));
  let st = await gcal.sync();
  assert.equal(st.pending.side, "pull");
  assert.equal(st.pending.items.length, 5);
  assert.equal(live(), n0);
  assert.equal(sent.length, 1); // 멈추면 폰에 알린다
  assert.equal(sent[0].url, "/#/settings");
  assert.match(sent[0].body, /구글 캘린더에서 5개/);
  st = await gcal.sync(); // 확인 전에는 그대로, 알림도 다시 안 보낸다
  assert.ok(st.pending);
  assert.equal(sent.length, 1);
  st = (await call("/gcal/sync", "POST", { confirm: "reject" })).data;
  assert.equal(st.pending, null);
  assert.equal(live(), n0);
  const again = made
    .map((id) => g.bySolos(id))
    .filter((e) => e.status !== "cancelled");
  assert.equal(again.length, 5); // 구글에 다시 만들었다
  // solos에서 5개 삭제 → 멈춤 → 진행
  for (const id of made) await call("/tasks/" + id, "DELETE");
  st = await gcal.sync();
  assert.equal(st.pending.side, "push");
  assert.match(sent[1].body, /solos에서 5개/);
  assert.ok(again.every((e) => g.get(e.id).status !== "cancelled"));
  st = (await call("/gcal/sync", "POST", { confirm: "accept" })).data;
  assert.equal(st.pending, null);
  assert.ok(again.every((e) => g.get(e.id).status === "cancelled"));
  assert.equal(sent.length, 2);
});

test("알림이 실패해도 멈춤은 남는다", async () => {
  const made = [];
  for (let i = 0; i < 5; i++) {
    const r = await call("/tasks", "POST", {
      title: "알림 실패 " + i,
      kind: "event",
      start_date: "2026-12-0" + (i + 1),
    });
    made.push(r.data.id);
  }
  await gcal.sync();
  gcal.useNotify(async () => {
    throw new Error("푸시 서버 오류");
  });
  for (const id of made) await call("/tasks/" + id, "DELETE");
  let st = await gcal.sync();
  assert.equal(st.pending.side, "push");
  st = (await call("/gcal/sync", "POST", { confirm: "accept" })).data;
  assert.equal(st.pending, null);
});

after(async () => {
  gcal.useApi(null);
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(temp, { recursive: true, force: true });
});
