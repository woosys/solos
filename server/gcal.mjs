import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { db, now, uid } from "./db.mjs";
import { configDir, gcalCalendarId, gcalLabel, port } from "./config.mjs";
import { NOTICE_TTL, sendAll } from "./push.mjs";

// 구글 기본 캘린더(또는 SOLOS_GCAL_CALENDAR_ID)와 solos DB를 양방향으로 맞춘다.
// - 날짜가 있는 항목만: 일정(event), 마감일 있는 할 일(task → 마감일 종일 일정, 끝내면 제목 앞에 ✓)
// - 반복 일정·특수 일정(Gmail 자동 일정 등)은 아직 다루지 않는다.
// - 한 번에 5개 이상 지워지면 멈추고 화면에서 확인받는다.
const DONE = "✓ ";
const DELETE_LIMIT = 5;
const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

const getMeta = (k) =>
  db.prepare("SELECT value FROM meta WHERE key=?").get(k)?.value;
const setMeta = (k, v) =>
  v == null
    ? db.prepare("DELETE FROM meta WHERE key=?").run(k)
    : db
        .prepare(
          "INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
        .run(k, v);
const getJson = (k) => {
  const v = getMeta(k);
  return v ? JSON.parse(v) : null;
};
const setJson = (k, v) => setMeta(k, v == null ? null : JSON.stringify(v));

// ---------- 구글 인증과 API ----------
const dir = () => configDir();
const clientFile = () => join(dir(), "google-client.json");
const tokenFile = () => join(dir(), "google-token.json");
const client = () => {
  const d = JSON.parse(readFileSync(clientFile(), "utf8"));
  return d.installed || d.web;
};
const redirect = () =>
  `http://127.0.0.1:${port()}/api/gcal/callback`;
const SCOPE = "https://www.googleapis.com/auth/calendar.events";
const calUrl = () =>
  `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(gcalCalendarId())}/events`;
let pendingAuth = null;

export function authUrl() {
  if (!existsSync(clientFile()))
    throw fail(`${clientFile()} 파일이 없어요.`);
  const verifier = randomBytes(32).toString("base64url"),
    state = randomBytes(16).toString("base64url");
  pendingAuth = { state, verifier, at: Date.now() };
  return (
    "https://accounts.google.com/o/oauth2/v2/auth?" +
    new URLSearchParams({
      client_id: client().client_id,
      redirect_uri: redirect(),
      response_type: "code",
      scope: SCOPE,
      access_type: "offline",
      prompt: "consent",
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    })
  );
}
function saveToken(t) {
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeFileSync(tokenFile(), JSON.stringify(t), { mode: 0o600 });
}
async function tokenRequest(params) {
  const c = client();
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: c.client_id,
      client_secret: c.client_secret,
      ...params,
    }),
  });
  const t = await r.json();
  if (!r.ok)
    throw fail("구글 인증 실패: " + (t.error_description || t.error), 502);
  return { ...t, expires_at: Date.now() + t.expires_in * 1000 };
}
export async function finishAuth(code, state) {
  if (
    !pendingAuth ||
    state !== pendingAuth.state ||
    Date.now() - pendingAuth.at > 600000
  )
    throw fail("인증 요청이 만료됐어요. 설정에서 다시 연결해 주세요.");
  const t = await tokenRequest({
    code,
    redirect_uri: redirect(),
    grant_type: "authorization_code",
    code_verifier: pendingAuth.verifier,
  });
  pendingAuth = null;
  if (!t.refresh_token) throw fail("구글이 refresh token을 주지 않았어요.");
  saveToken(t);
}
async function accessToken() {
  const t = JSON.parse(readFileSync(tokenFile(), "utf8"));
  if (t.access_token && t.expires_at > Date.now() + 60000)
    return t.access_token;
  const n = await tokenRequest({
    refresh_token: t.refresh_token,
    grant_type: "refresh_token",
  });
  saveToken({ ...t, ...n });
  return n.access_token;
}
async function call(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: {
      Authorization: "Bearer " + (await accessToken()),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204) return null;
  const d = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Object.assign(
      new Error(`구글 API ${r.status}: ${d.error?.message || ""}`),
      { code: r.status },
    );
  return d;
}
export const google = {
  async list(syncToken) {
    const items = [];
    let page, next;
    do {
      const q = new URLSearchParams({
        maxResults: "2500",
        showDeleted: "true",
      });
      if (syncToken) q.set("syncToken", syncToken);
      if (page) q.set("pageToken", page);
      const d = await call("GET", calUrl() + "?" + q);
      items.push(...d.items);
      page = d.nextPageToken;
      next = d.nextSyncToken;
    } while (page);
    return { items, nextSyncToken: next };
  },
  insert: (ev) => call("POST", calUrl(), ev),
  patch: (id, ev) => call("PATCH", calUrl() + "/" + encodeURIComponent(id), ev),
  remove: (id) =>
    call("DELETE", calUrl() + "/" + encodeURIComponent(id)).catch((e) => {
      if (e.code === 404 || e.code === 410) return null;
      throw e;
    }),
};

let backend = google;
export const useApi = (api) => (backend = api); // 테스트용 가짜 캘린더
let notify = (p) => sendAll(p, { ttl: NOTICE_TTL });
export const useNotify = (fn) => (notify = fn); // 테스트용

// ---------- 항목 ↔ 일정 변환 ----------
const addDay = (k, n) => {
  const d = new Date(k + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const localDay = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export const syncable = (t) =>
  !t.deleted_at &&
  ((t.kind === "event" && !!(t.start_date || t.start_at)) ||
    (t.kind === "task" && !!t.due_date));

export function toEvent(t, colorOf) {
  const ev = {
    summary: (t.kind === "task" && t.status === "done" ? DONE : "") + t.title,
    description: t.description || "",
    extendedProperties: { private: { solosId: t.id } },
  };
  const color = colorOf(t.area_id);
  if (color) ev.colorId = color; // 카테고리가 없으면 구글 쪽 색은 건드리지 않는다.
  if (t.kind === "task") {
    ev.start = { date: t.due_date, dateTime: null };
    ev.end = { date: addDay(t.due_date, 1), dateTime: null };
  } else if (t.start_date) {
    ev.start = { date: t.start_date, dateTime: null };
    ev.end = { date: addDay(t.end_date || t.start_date, 1), dateTime: null };
  } else {
    const end =
      t.end_at || new Date(Date.parse(t.start_at) + 3600000).toISOString();
    ev.start = { dateTime: t.start_at, date: null };
    ev.end = { dateTime: end, date: null };
  }
  return ev;
}

// 구글 일정 → 항목 칸. kind는 이미 연결된 항목이면 그 종류를 따른다.
export function fromEvent(ev, kind, areaOf, current = {}) {
  let title = (ev.summary || "(제목 없음)").slice(0, 300);
  const f = { description: (ev.description || "").slice(0, 12000) };
  const area = ev.colorId ? areaOf(ev.colorId) : undefined;
  if (area) f.area_id = area;
  if (kind === "task") {
    const done = title.startsWith(DONE);
    if (done) title = title.slice(DONE.length) || title;
    f.status = done
      ? "done"
      : current.status === "done"
        ? "todo"
        : current.status || "todo";
    f.due_date = ev.start.date || localDay(ev.start.dateTime);
  } else if (ev.start.date) {
    const last = addDay(ev.end?.date || addDay(ev.start.date, 1), -1);
    Object.assign(f, {
      start_date: ev.start.date,
      end_date: last > ev.start.date ? last : null,
      start_at: null,
      end_at: null,
    });
  } else {
    const s = new Date(ev.start.dateTime).toISOString(),
      e = ev.end?.dateTime ? new Date(ev.end.dateTime).toISOString() : null;
    Object.assign(f, {
      start_at: s,
      end_at: e && e > s ? e : null,
      start_date: null,
      end_date: null,
    });
  }
  f.title = title;
  return f;
}

// ---------- 구글과 같은 색 ----------
// 구글은 기본 11색을 colorId로, 새 팔레트·직접 만든 라벨은 eventLabelId로만 알려준다.
// 라벨 id → 색 표는 API로 못 읽어서 구글 화면에서 뽑아 meta에 둔다(POST /api/gcal/labels).
const PALETTE = {
  1: "#7986CB",
  2: "#33B679",
  3: "#8E24AA",
  4: "#E67C73",
  5: "#F6BF26",
  6: "#F4511E",
  7: "#039BE5",
  8: "#616161",
  9: "#3F51B5",
  10: "#0B8043",
  11: "#D50000",
};
export const labels = () =>
  getJson("gcal_labels") || { calendar: "#7986CB", labels: {} };
export function setLabels(b) {
  const hex = (c) => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c);
  const list = Object.entries(b?.labels || {});
  if (
    !hex(b?.calendar) ||
    list.length > 200 ||
    list.some(
      ([id, v]) =>
        !/^[0-9a-fA-F-]{36}$/.test(id) ||
        !hex(v?.color) ||
        typeof v?.name !== "string" ||
        v.name.length > 50,
    )
  )
    throw fail("라벨 표가 올바르지 않아요.");
  setJson("gcal_labels", { calendar: b.calendar, labels: b.labels });
  return labels();
}
export function eventColor(colorId, labelId, l = labels()) {
  return (
    PALETTE[colorId] || l.labels[labelId]?.color || l.calendar || PALETTE[1]
  );
}

// ---------- 동기화 ----------
const log = (direction, action, item, event, detail = "") =>
  db
    .prepare(
      "INSERT INTO sync_log(at,direction,action,item_id,event_id,detail) VALUES(?,?,?,?,?,?)",
    )
    .run(now(), direction, action, item, event, detail);
const linkOfEvent = (id) =>
  db.prepare("SELECT * FROM gcal_links WHERE event_id=?").get(id);
const linkOfItem = (id) =>
  db.prepare("SELECT * FROM gcal_links WHERE item_id=?").get(id);
const item = (id) => db.prepare("SELECT * FROM tasks WHERE id=?").get(id);
const setLink = (itemId, ev, syncedAt) =>
  db
    .prepare(
      "INSERT INTO gcal_links(item_id,event_id,etag,remote_updated,synced_at,readonly,color_id,label_id) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(item_id) DO UPDATE SET event_id=excluded.event_id,etag=excluded.etag,remote_updated=excluded.remote_updated,synced_at=excluded.synced_at,readonly=excluded.readonly,color_id=excluded.color_id,label_id=excluded.label_id",
    )
    .run(
      itemId,
      ev.id,
      ev.etag || null,
      ev.updated || null,
      syncedAt,
      ev.organizer && !ev.organizer.self ? 1 : 0, // 남이 만든 초대 일정은 색만 바꾼다
      ev.colorId || null,
      ev.eventLabelId || null,
    );
function colorMaps() {
  const areas = db.prepare("SELECT id,gcal_color_id FROM areas").all();
  const byColor = new Map(areas.map((a) => [a.gcal_color_id, a.id]));
  const byArea = new Map(areas.map((a) => [a.id, a.gcal_color_id]));
  return {
    areaOf: (c) => byColor.get(c),
    colorOf: (a) => (a ? byArea.get(a) : null),
  };
}
const skipReason = (ev) =>
  ev.recurrence || ev.recurringEventId
    ? "recurring"
    : ev.eventType && ev.eventType !== "default"
      ? "special"
      : null;
const evEnd = (ev) =>
  ev.end?.date
    ? addDay(ev.end.date, -1)
    : ev.end?.dateTime
      ? localDay(ev.end.dateTime)
      : "";

// 받아 온 일정으로 할 일을 정한다(아직 쓰지 않음).
function planPull(events, since) {
  const plan = {
    create: [],
    update: [],
    remove: [],
    skipped: {},
    conflicts: [],
  };
  const skip = (why) => (plan.skipped[why] = (plan.skipped[why] || 0) + 1);
  for (const ev of events) {
    const link =
      linkOfEvent(ev.id) ||
      (ev.extendedProperties?.private?.solosId &&
        item(ev.extendedProperties.private.solosId) && {
          item_id: ev.extendedProperties.private.solosId,
          event_id: ev.id,
          etag: null,
          synced_at: "",
          relink: true,
        });
    if (ev.status === "cancelled") {
      if (link && !link.relink) plan.remove.push({ ev, link });
      continue;
    }
    const why = skipReason(ev);
    if (why) {
      skip(why);
      continue;
    }
    if (link) {
      if (ev.etag && ev.etag === link.etag) continue; // 내가 보낸 변경이 돌아온 것
      const t = item(link.item_id);
      if (!t || t.deleted_at) continue; // 지운 항목은 push에서 구글 쪽도 지운다
      if (t.updated_at > link.synced_at && t.updated_at > (ev.updated || "")) {
        plan.conflicts.push({ ev, t }); // 양쪽이 바꿨고 solos가 나중이면 solos를 따른다
        continue;
      }
      plan.update.push({ ev, t, link });
    } else if (since && evEnd(ev) < since) skip("old");
    else plan.create.push({ ev });
  }
  return plan;
}

function applyPull(plan, at = now()) {
  const { areaOf } = colorMaps();
  for (const { ev } of plan.create) {
    const f = fromEvent(ev, "event", areaOf);
    const id = uid();
    db.prepare(
      `INSERT INTO tasks(id,title,description,project_id,area_id,kind,status,priority,due_date,start_at,end_at,start_date,end_date,next_check,links,created_at,updated_at)
       VALUES(?,?,?,NULL,?,'event','todo','normal',NULL,?,?,?,?,NULL,'[]',?,?)`,
    ).run(
      id,
      f.title,
      f.description,
      f.area_id || null,
      f.start_at,
      f.end_at,
      f.start_date,
      f.end_date,
      at,
      at,
    );
    setLink(id, ev, at);
    log("pull", "create", id, ev.id, f.title);
  }
  for (const { ev, t, link } of plan.update) {
    const f = fromEvent(ev, t.kind, areaOf, t);
    const cols = Object.keys(f);
    db.prepare(
      `UPDATE tasks SET ${cols.map((c) => c + "=?")},updated_at=? WHERE id=?`,
    ).run(...Object.values(f), at, t.id);
    setLink(t.id, ev, at);
    log("pull", link.relink ? "relink" : "update", t.id, ev.id, f.title);
  }
  for (const { ev, t } of plan.conflicts)
    log("pull", "conflict-local-wins", t.id, ev.id, ev.summary || "");
  for (const { ev, link } of plan.remove) {
    const t = item(link.item_id);
    if (t && !t.deleted_at)
      db.prepare("UPDATE tasks SET deleted_at=?,updated_at=? WHERE id=?").run(
        at,
        at,
        t.id,
      );
    db.prepare("DELETE FROM gcal_links WHERE event_id=?").run(ev.id);
    log("pull", "delete", link.item_id, ev.id, t?.title || "");
  }
}

function planPush() {
  const plan = { insert: [], patch: [], remove: [] };
  for (const t of db.prepare("SELECT * FROM tasks").all()) {
    const link = linkOfItem(t.id);
    if (link && !syncable(t)) plan.remove.push({ t, link });
    else if (link && t.updated_at > link.synced_at)
      plan.patch.push({ t, link });
    else if (!link && syncable(t)) plan.insert.push({ t });
  }
  return plan;
}

async function applyPush(plan, api) {
  const { colorOf } = colorMaps();
  for (const { t } of plan.insert) {
    const ev = await api.insert(toEvent(t, colorOf));
    setLink(t.id, ev, t.updated_at);
    log("push", "create", t.id, ev.id, t.title);
  }
  for (const { t, link } of plan.patch) {
    let ev = toEvent(t, colorOf);
    const remote = link.readonly ? { colorId: ev.colorId } : ev;
    try {
      ev = await api.patch(link.event_id, remote);
    } catch (e) {
      if (e.code !== 404 && e.code !== 410) throw e;
      ev = await api.insert(toEvent(t, colorOf)); // 구글 쪽에서 사라졌으면 다시 만든다
    }
    setLink(t.id, ev, t.updated_at);
    log("push", "update", t.id, ev.id, t.title);
  }
  for (const { t, link } of plan.remove) {
    await api.remove(link.event_id);
    db.prepare("DELETE FROM gcal_links WHERE item_id=?").run(t.id);
    log("push", "delete", t.id, link.event_id, t.title);
  }
}

const count = (p) =>
  Object.fromEntries(
    Object.entries(p).map(([k, v]) => [k, Array.isArray(v) ? v.length : v]),
  );
const brief = (rows) =>
  rows.map(({ ev, t, link }) => ({
    title: t?.title || item(link?.item_id)?.title || ev?.summary || "",
    item_id: t?.id || link?.item_id,
    event_id: ev?.id || link?.event_id,
  }));
const defaultSince = () => {
  const d = new Date();
  d.setDate(d.getDate() - Number(process.env.SOLOS_GCAL_SINCE_DAYS || 365));
  return localDay(d.toISOString());
};

export function status() {
  return {
    connected: existsSync(tokenFile()),
    enabled: getMeta("gcal_enabled") === "1",
    pending: getJson("gcal_pending"),
    last: getJson("gcal_last"),
    since: getMeta("gcal_since") || defaultSince(),
    calendarLabel: gcalLabel(),
  };
}
export function setEnabled(on) {
  if (on && !existsSync(tokenFile()))
    throw fail("먼저 구글 계정을 연결해 주세요.");
  setMeta("gcal_enabled", on ? "1" : null);
  return status();
}

// 시험 실행: 처음 동기화하면 무엇이 바뀌는지 보여주기만 한다.
export async function dryRun({ api = backend } = {}) {
  const { items } = await api.list(getMeta("gcal_sync_token") || null);
  const pull = planPull(items, status().since);
  const push = planPush();
  const colors = {};
  for (const { ev } of pull.create)
    colors[ev.colorId || "없음"] = (colors[ev.colorId || "없음"] || 0) + 1;
  return {
    events: items.length,
    pull: count(pull),
    push: count(push),
    colors,
    samples: pull.create.slice(0, 12).map(({ ev }) => ({
      title: ev.summary || "",
      start: ev.start?.date || ev.start?.dateTime,
      colorId: ev.colorId || null,
    })),
    removals: brief([...pull.remove, ...push.remove]),
  };
}

let running = null,
  timer = null;
// 웹·CLI에서 항목을 바꾸면 10초 뒤 한 번 맞춘다.
export function kick() {
  if (getMeta("gcal_enabled") !== "1") return;
  clearTimeout(timer);
  timer = setTimeout(() => sync().catch(() => {}), 10000);
  timer.unref?.();
}
// confirm: "accept"(지우기 진행) | "reject"(지우지 않고 되살림)
export function sync(opts) {
  running ||= runSync(opts).finally(() => (running = null));
  return running;
}
async function runSync({ api = backend, confirm = null } = {}) {
  const st = status();
  if (!st.enabled) return st;
  if (st.pending && !confirm) return st;
  try {
    let token = getMeta("gcal_sync_token") || null,
      res;
    try {
      res = await api.list(token);
    } catch (e) {
      if (e.code !== 410) throw e;
      token = null; // 토큰이 만료되면 처음부터 다시 받는다
      res = await api.list(null);
    }
    if (getMeta("gcal_colors_filled") !== "1") {
      // 색 칸을 만들기 전에 연결된 일정은 한 번 전체를 받아 색만 채운다.
      const all = token ? (await api.list(null)).items : res.items;
      const up = db.prepare(
        "UPDATE gcal_links SET color_id=?,label_id=? WHERE event_id=?",
      );
      for (const ev of all)
        up.run(ev.colorId || null, ev.eventLabelId || null, ev.id);
      setMeta("gcal_colors_filled", "1");
    }
    const pull = planPull(res.items, token ? null : st.since);
    if (pull.remove.length >= DELETE_LIMIT && confirm !== "accept") {
      if (confirm === "reject") {
        // 구글에서 지운 것을 solos에는 남기고, 다음 push로 구글에 다시 만든다.
        for (const { link } of pull.remove)
          db.prepare("DELETE FROM gcal_links WHERE item_id=?").run(
            link.item_id,
          );
        pull.remove = [];
      } else return pause("pull", pull.remove);
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      applyPull(pull);
      setMeta("gcal_sync_token", res.nextSyncToken);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    const push = planPush();
    if (push.remove.length >= DELETE_LIMIT && confirm !== "accept") {
      if (confirm === "reject") {
        // solos에서 지운 것을 되살린다. 구글 일정은 그대로 있다.
        for (const { t, link } of push.remove) {
          if (t.deleted_at)
            db.prepare("UPDATE tasks SET deleted_at=NULL WHERE id=?").run(t.id);
          db.prepare("UPDATE gcal_links SET synced_at=? WHERE item_id=?").run(
            item(t.id).updated_at,
            link.item_id,
          );
        }
        push.remove = push.remove.filter(({ t }) => !t.deleted_at);
      } else return pause("push", push.remove);
    }
    await applyPush(push, api);
    setJson("gcal_pending", null);
    setJson("gcal_last", { at: now(), pull: count(pull), push: count(push) });
  } catch (e) {
    setJson("gcal_last", { at: now(), error: e.message });
    console.error("gcal:", e.message);
  }
  return status();
}
// 멈춘 줄 모르고 지나가지 않게 폰에 알린다. 알림이 실패해도 멈춤은 그대로 둔다.
async function pause(side, rows) {
  setJson("gcal_pending", { side, at: now(), items: brief(rows) });
  log(side, "paused", null, null, `${rows.length}개 삭제 대기`);
  try {
    await notify({
      title: "캘린더 동기화 멈춤",
      body: `${side === "pull" ? "구글 캘린더" : "solos"}에서 ${rows.length}개가 한 번에 지워졌어요. 지울지 되살릴지 골라 주세요.`,
      url: "/#/settings",
      tag: "gcal-paused",
    });
  } catch (e) {
    console.error("push:", e.message);
  }
  return status();
}
