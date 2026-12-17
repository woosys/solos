import express from "express";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { backup } from "node:sqlite";
import { unlink } from "node:fs/promises";
import {
  db,
  dataDir,
  dbPath,
  uid,
  now,
  bootstrap,
  purgeTrash,
  transaction,
} from "./db.mjs";
import { port } from "./config.mjs";
import { applicationsEnabled, readApplications } from "./applications.mjs";
import { originError, ownerError } from "./auth.mjs";
import {
  chatMessages,
  interruptChat,
  listChatSessions,
  sendChat,
} from "./chat.mjs";
import { systemStatus } from "./sysinfo.mjs";
import { attachTerminal, capture, createSession } from "./term.mjs";
import {
  deleteUpload,
  listUploads,
  saveUpload,
  serveUpload,
} from "./uploads.mjs";
import {
  authUrl,
  dryRun,
  eventColor,
  labels,
  setLabels,
  finishAuth,
  kick,
  setEnabled,
  status as gcalStatus,
  sync,
} from "./gcal.mjs";
import {
  addFile,
  createMessage,
  deleteMessage,
  listMessages,
  message,
  notifyMessage,
  sendFile,
  setRead,
  unread,
} from "./inbox.mjs";
import {
  notice,
  pushSettings,
  sendAll,
  setMorning,
  subscribe,
  tick,
  unsubscribe,
} from "./push.mjs";
export const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  // 터미널 WebSocket은 같은 주소로만 연다. ('self'가 wss를 못 받는 브라우저가 있어 주소를 적는다.)
  const host = /^[a-z0-9.-]+(:\d+)?$/i.test(req.headers.host || "")
    ? req.headers.host
    : null;
  res.setHeader(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'${host ? ` wss://${host} ws://${host}` : ""}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
  );
  const owner = ownerError(req);
  if (owner) return res.status(403).json({ error: owner });
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const bad = originError(req);
    if (bad) return res.status(403).json({ error: bad });
  }
  if (req.path.startsWith("/api")) res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "256kb" }));
// 항목이 바뀌면 캘린더 동기화를 예약한다.
app.use("/api/tasks", (req, res, next) => {
  if (req.method !== "GET")
    res.on("finish", () => res.statusCode < 400 && kick());
  next();
});
const error = (message, status = 400) =>
  Object.assign(new Error(message), { status });
const txt = (x, max = 300) => {
  if (typeof x !== "string" || !x.trim() || x.length > max)
    throw error(`내용을 1~${max}자로 입력해 주세요.`);
  return x.trim();
};
const optional = (x, max = 12000) => {
  if (x == null) return "";
  if (typeof x !== "string" || x.length > max)
    throw error("내용이 너무 길거나 올바르지 않습니다.");
  return x;
};
const choice = (x, values) => {
  if (!values.includes(x)) throw error("올바르지 않은 상태입니다.");
  return x;
};
const projectId = (x) => {
  if (!x) return null;
  if (!db.prepare("SELECT id FROM projects WHERE id=?").get(x))
    throw error("프로젝트를 찾을 수 없습니다.");
  return x;
};
const dateOnly = (x) => {
  if (!x) return null;
  if (
    typeof x !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(x) ||
    Number.isNaN(Date.parse(x)) ||
    new Date(x).toISOString().slice(0, 10) !== x
  )
    throw error("날짜를 확인해 주세요.");
  return x;
};
const instant = (x) => {
  if (!x) return null;
  if (
    typeof x !== "string" ||
    !/[zZ]|[+-]\d\d:\d\d$/.test(x) ||
    Number.isNaN(Date.parse(x))
  )
    throw error("일정 시간을 확인해 주세요.");
  return new Date(x).toISOString();
};
const areaId = (x) => {
  if (!x) return null;
  if (!db.prepare("SELECT id FROM areas WHERE id=?").get(x))
    throw error("카테고리를 찾을 수 없습니다.");
  return x;
};
const linkList = (x) => {
  if (
    !Array.isArray(x) ||
    x.length > 20 ||
    x.some((l) => typeof l !== "string" || !l.trim() || l.length > 2000)
  )
    throw error("링크를 확인해 주세요.");
  return JSON.stringify(x.map((l) => l.trim()));
};
const kinds = ["task", "event", "watch", "someday"];
function row(table, id) {
  const r = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
  if (!r) throw error("항목을 찾을 수 없습니다.", 404);
  return r;
}
const taskOut = (r) => ({ ...r, links: JSON.parse(r.links) });
function liveTask(id) {
  const r = row("tasks", id);
  if (r.deleted_at)
    throw error("휴지통에 있는 항목입니다. 먼저 복원해 주세요.", 409);
  return r;
}
function taskData(b = {}, old = {}) {
  const d = { ...old, ...b };
  const start = instant(d.start_at),
    end = instant(d.end_at);
  if (end && (!start || end <= start))
    throw error("종료 시간은 시작 시간보다 뒤여야 합니다.");
  const startDate = dateOnly(d.start_date),
    endDate = dateOnly(d.end_date);
  if (endDate && (!startDate || endDate < startDate))
    throw error("종일 일정의 끝 날짜를 확인해 주세요.");
  if (startDate && start)
    throw error("종일 일정과 시간 일정을 함께 쓸 수 없습니다.");
  const kind = choice(d.kind || "task", kinds);
  if (kind === "event" && !start && !startDate)
    throw error("일정에는 날짜나 시간이 필요합니다.");
  const project = projectId(d.project_id);
  const area =
    areaId(d.area_id) ||
    (project &&
      db.prepare("SELECT area_id FROM projects WHERE id=?").get(project)
        .area_id);
  return {
    title: txt(d.title),
    description: optional(d.description),
    project_id: project,
    area_id: area || null,
    kind,
    status: choice(d.status || "todo", ["todo", "doing", "done"]),
    priority: choice(d.priority || "normal", ["low", "normal", "high"]),
    due_date: dateOnly(d.due_date),
    start_at: start,
    end_at: end,
    start_date: startDate,
    end_date: endDate,
    next_check: dateOnly(d.next_check),
    links: "links" in b ? linkList(b.links) : old.links || "[]",
  };
}
function insertTask(b) {
  const id = uid(),
    t = now(),
    data = taskData(b),
    cols = Object.keys(data);
  db.prepare(
    `INSERT INTO tasks(id,${cols},created_at,updated_at) VALUES(?,${cols.map(() => "?")},?,?)`,
  ).run(id, ...Object.values(data), t, t);
  return taskOut(row("tasks", id));
}
const colors = [
  "#758d70",
  "#bb6045",
  "#738ea3",
  "#a68a58",
  "#9a819f",
  "#699b98",
];
const GCAL_PALETTE = {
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
const gcalIdForColor = (hex) => {
  const up = String(hex || "").toUpperCase();
  return (
    Object.entries(GCAL_PALETTE).find(([, c]) => c.toUpperCase() === up)?.[0] ||
    null
  );
};
function areaStyle(b, fallback = { color: "#7986CB", gcal_color_id: "1" }) {
  let gcal = fallback.gcal_color_id;
  if ("gcal_color_id" in b) {
    if (b.gcal_color_id == null || b.gcal_color_id === "") gcal = null;
    else if (/^(?:[1-9]|10|11)$/.test(String(b.gcal_color_id)))
      gcal = String(b.gcal_color_id);
    else throw error("구글 캘린더 색 번호를 확인해 주세요.");
  }
  let color = fallback.color;
  if ("color" in b && b.color != null) {
    if (typeof b.color !== "string" || !/^#[a-fA-F0-9]{6}$/.test(b.color))
      throw error("색상은 #RRGGBB 형식이어야 합니다.");
    color = b.color.toUpperCase();
    if (!("gcal_color_id" in b)) gcal = gcalIdForColor(color);
  } else if ("gcal_color_id" in b && gcal) {
    color = GCAL_PALETTE[gcal];
  }
  return { color, gcal_color_id: gcal };
}
function makeAreaId(name, requested) {
  if (requested != null && requested !== "") {
    if (
      typeof requested !== "string" ||
      !/^[a-z0-9_-]{1,32}$/i.test(requested) ||
      requested.toLowerCase() === "none"
    )
      throw error("카테고리 id는 영문·숫자·-·_로 32자까지예요.");
    if (db.prepare("SELECT 1 FROM areas WHERE id=?").get(requested))
      throw error("이미 사용 중인 카테고리 id예요.", 409);
    return requested;
  }
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  if (slug && slug !== "none" && !db.prepare("SELECT 1 FROM areas WHERE id=?").get(slug))
    return slug;
  for (let i = 0; i < 10; i++) {
    const id = `area-${uid().slice(0, 6)}`;
    if (!db.prepare("SELECT 1 FROM areas WHERE id=?").get(id)) return id;
  }
  return `area-${uid().slice(0, 12)}`;
}
app.get("/api/health", (req, res) => res.json({ ok: true }));
app.get("/api/info", (req, res) =>
  res.json({
    dataDir,
    dbPath,
    port: port(),
    features: {
      applications: applicationsEnabled(),
    },
  }),
);
app.get("/api/workspace", (req, res) =>
  res.json({
    areas: db.prepare("SELECT * FROM areas ORDER BY sort").all(),
    projects: db.prepare("SELECT * FROM projects ORDER BY created_at").all(),
    tasks: (() => {
      // 구글과 연결된 항목은 구글에 보이는 색을 같이 준다.
      // solos에서 고친 게 아직 안 갔으면(카테고리를 바꾼 직후 등) 카테고리 색을 쓰게 비워 둔다.
      const l = labels();
      return db
        .prepare(
          `SELECT t.*, g.color_id AS g_color, g.label_id AS g_label, g.synced_at AS g_synced, g.item_id AS g_linked
           FROM tasks t LEFT JOIN gcal_links g ON g.item_id=t.id
           WHERE t.deleted_at IS NULL ORDER BY t.created_at DESC`,
        )
        .all()
        .map(({ g_color, g_label, g_synced, g_linked, ...t }) => ({
          ...taskOut(t),
          gcal_color:
            !g_linked || (t.area_id && t.updated_at > g_synced)
              ? null
              : eventColor(g_color, g_label, l),
        }));
    })(),
    trash: db
      .prepare(
        "SELECT * FROM tasks WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC",
      )
      .all()
      .map(taskOut),
    notes: db.prepare("SELECT * FROM notes ORDER BY updated_at DESC").all(),
    unread: unread(),
  }),
);
app.get("/api/applications", (req, res) => res.json(readApplications()));
app.post("/api/areas", (req, res) => {
  const b = req.body || {};
  const name = txt(b.name, 40);
  if (db.prepare("SELECT 1 FROM areas WHERE name=?").get(name))
    throw error("이미 같은 이름의 카테고리가 있어요.", 409);
  const id = makeAreaId(name, b.id);
  const { color, gcal_color_id } = areaStyle(b);
  const sort =
    (db.prepare("SELECT COALESCE(MAX(sort), 0) AS m FROM areas").get().m || 0) +
    1;
  db.prepare(
    "INSERT INTO areas(id,name,sort,color,gcal_color_id) VALUES(?,?,?,?,?)",
  ).run(id, name, sort, color, gcal_color_id);
  res.status(201).json(row("areas", id));
});
app.post("/api/areas/reorder", (req, res) => {
  const ids = req.body?.ids;
  const existing = db
    .prepare("SELECT id FROM areas ORDER BY sort")
    .all()
    .map((r) => r.id);
  if (
    !Array.isArray(ids) ||
    ids.length !== existing.length ||
    new Set(ids).size !== existing.length ||
    ids.some((id) => !existing.includes(id))
  )
    throw error("카테고리 순서 목록이 올바르지 않아요.");
  transaction(() => {
    const up = db.prepare("UPDATE areas SET sort=? WHERE id=?");
    ids.forEach((id, i) => up.run(i + 1, id));
  });
  res.json(db.prepare("SELECT * FROM areas ORDER BY sort").all());
});
app.patch("/api/areas/:id", (req, res) => {
  const old = row("areas", req.params.id);
  const b = req.body || {};
  const name = "name" in b ? txt(b.name, 40) : old.name;
  if (
    name !== old.name &&
    db.prepare("SELECT 1 FROM areas WHERE name=? AND id!=?").get(name, old.id)
  )
    throw error("이미 같은 이름의 카테고리가 있어요.", 409);
  const { color, gcal_color_id } = areaStyle(b, old);
  const sort =
    "sort" in b && Number.isInteger(b.sort) && b.sort > 0 ? b.sort : old.sort;
  db.prepare(
    "UPDATE areas SET name=?,sort=?,color=?,gcal_color_id=? WHERE id=?",
  ).run(name, sort, color, gcal_color_id, old.id);
  res.json(row("areas", old.id));
});
app.delete("/api/areas/:id", (req, res) => {
  const old = row("areas", req.params.id);
  transaction(() => {
    db.prepare("UPDATE tasks SET area_id=NULL WHERE area_id=?").run(old.id);
    db.prepare("UPDATE projects SET area_id=NULL WHERE area_id=?").run(old.id);
    db.prepare("DELETE FROM areas WHERE id=?").run(old.id);
  });
  res.json({ ok: true });
});
app.post("/api/projects", (req, res) => {
  const b = req.body,
    id = uid(),
    t = now();
  db.prepare(
    "INSERT INTO projects(id,name,description,status,color,area_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
  ).run(
    id,
    txt(b.name, 160),
    optional(b.description),
    choice(b.status || "active", ["active", "paused", "done"]),
    /^#[a-fA-F0-9]{6}$/.test(b.color) ? b.color : colors[0],
    areaId(b.area_id),
    t,
    t,
  );
  res.status(201).json(row("projects", id));
});
app.patch("/api/projects/:id", (req, res) => {
  const old = row("projects", req.params.id),
    b = { ...old, ...req.body };
  db.prepare(
    "UPDATE projects SET name=?,description=?,status=?,color=?,area_id=?,updated_at=? WHERE id=?",
  ).run(
    txt(b.name, 160),
    optional(b.description),
    choice(b.status, ["active", "paused", "done"]),
    /^#[a-fA-F0-9]{6}$/.test(b.color) ? b.color : old.color,
    areaId(b.area_id),
    now(),
    old.id,
  );
  res.json(row("projects", old.id));
});
app.post("/api/tasks", (req, res) =>
  res.status(201).json(insertTask(req.body)),
);
app.patch("/api/tasks/:id", (req, res) => {
  const old = liveTask(req.params.id);
  if (req.body?._updated_at && old.updated_at !== req.body._updated_at)
    throw error(
      "다른 화면에서 변경된 항목입니다. 닫았다가 다시 열어 주세요.",
      409,
    );
  const data = taskData(req.body, old);
  db.prepare(
    `UPDATE tasks SET ${Object.keys(data).map((c) => c + "=?")},updated_at=? WHERE id=?`,
  ).run(...Object.values(data), now(), old.id);
  res.json(taskOut(row("tasks", old.id)));
});
// 지우면 휴지통으로 간다. 휴지통에서 한 번 더 지우거나 30일이 지나면 영구 삭제.
app.delete("/api/tasks/:id", (req, res) => {
  const r = row("tasks", req.params.id);
  if (r.deleted_at) {
    db.prepare("DELETE FROM tasks WHERE id=?").run(r.id);
    return res.json({ ok: true, purged: true });
  }
  const t = now();
  db.prepare("UPDATE tasks SET deleted_at=?,updated_at=? WHERE id=?").run(
    t,
    t,
    r.id,
  );
  res.json({ ok: true, purged: false });
});
app.post("/api/tasks/:id/restore", (req, res) => {
  const r = row("tasks", req.params.id);
  if (!r.deleted_at) throw error("휴지통에 없는 항목입니다.", 409);
  db.prepare("UPDATE tasks SET deleted_at=NULL,updated_at=? WHERE id=?").run(
    now(),
    r.id,
  );
  res.json(taskOut(row("tasks", r.id)));
});
app.post("/api/notes", (req, res) => {
  const b = req.body,
    id = uid(),
    t = now();
  db.prepare("INSERT INTO notes VALUES(?,?,?,?,?,?)").run(
    id,
    txt(b.title),
    optional(b.body, 30000),
    projectId(b.project_id),
    t,
    t,
  );
  res.status(201).json(row("notes", id));
});
app.patch("/api/notes/:id", (req, res) => {
  const old = row("notes", req.params.id),
    b = { ...old, ...req.body };
  db.prepare(
    "UPDATE notes SET title=?,body=?,project_id=?,updated_at=? WHERE id=?",
  ).run(
    txt(b.title),
    optional(b.body, 30000),
    projectId(b.project_id),
    now(),
    old.id,
  );
  res.json(row("notes", old.id));
});
app.get("/api/push", (req, res) => res.json(pushSettings()));
app.patch("/api/push", (req, res) => {
  setMorning(req.body?.morning);
  res.json(pushSettings());
});
app.post("/api/push/subscribe", (req, res) => {
  subscribe(req.body);
  res.json(pushSettings());
});
app.post("/api/push/unsubscribe", (req, res) => {
  unsubscribe(String(req.body?.endpoint || ""));
  res.json(pushSettings());
});
app.post("/api/push/notice", async (req, res) =>
  res.json(await notice(req.body)),
);
app.post("/api/push/test", async (req, res) =>
  res.json(
    await sendAll({
      title: "solos 알림 시험",
      body: "이 기기에서 알림을 받을 수 있어요.",
      url: "/#/today",
      tag: "test",
    }),
  ),
);
// 받은함
app.get("/api/messages", (req, res) => res.json(listMessages()));
app.post("/api/messages", (req, res) =>
  res.status(201).json(createMessage(req.body)),
);
app.get("/api/messages/:id", (req, res) => res.json(message(req.params.id)));
// 파일 본문은 그대로 받는다. JSON으로 보내면 앞에서 읽혀 버리니 거절한다.
const rawBody = (req) => {
  if (req.is("json"))
    throw error(
      "파일은 Content-Type: application/octet-stream으로 보내 주세요.",
    );
  return req;
};
app.put("/api/messages/:id/files", async (req, res) =>
  res
    .status(201)
    .json(await addFile(req.params.id, req.query.name, rawBody(req))),
);
app.post("/api/messages/:id/notify", async (req, res) =>
  res.json(await notifyMessage(req.params.id)),
);
app.patch("/api/messages/:id", (req, res) =>
  res.json(setRead(req.params.id, !!req.body?.read)),
);
app.delete("/api/messages/:id", (req, res) => {
  deleteMessage(req.params.id);
  res.json({ ok: true });
});
app.get("/api/files/:id", (req, res) =>
  sendFile(req.params.id, req.query.download === "1", res),
);
// 올린 파일 (나 → 에이전트)
app.get("/api/uploads", (req, res) => res.json(listUploads()));
app.put("/api/uploads", async (req, res) =>
  res.status(201).json(await saveUpload(req.query.name, rawBody(req))),
);
app.get("/api/uploads/:name", (req, res) =>
  serveUpload(req.params.name, req.query.download === "1", res),
);
app.delete("/api/uploads/:name", (req, res) => {
  deleteUpload(req.params.name);
  res.json({ ok: true });
});
// 터미널 (WebSocket은 attachTerminal) · 채팅
app.get("/api/term/sessions", async (req, res) =>
  res.json(await listChatSessions()),
);
app.get("/api/term/system", async (req, res) => res.json(await systemStatus()));
app.post("/api/term/sessions", async (req, res) =>
  res.status(201).json(await createSession(req.body?.name)),
);
app.get("/api/term/capture", async (req, res) =>
  res.json(await capture(String(req.query.session || ""))),
);
// 채팅 보내기·중단은 터미널과 같은 보안: 같은 출처(Origin 필수)에서만 받는다.
const chatGuard = (req, res, next) => {
  const bad = originError(req, true);
  if (bad) return res.status(403).json({ error: bad });
  next();
};
app.get("/api/chat/:session/messages", async (req, res) =>
  res.json(await chatMessages(req.params.session, req.query)),
);
app.post("/api/chat/:session/send", chatGuard, async (req, res) =>
  res.json(
    await sendChat(req.params.session, req.body?.text, req.body?.immediate),
  ),
);
app.post("/api/chat/:session/interrupt", chatGuard, async (req, res) =>
  res.json(await interruptChat(req.params.session)),
);
app.get("/api/gcal", (req, res) => res.json(gcalStatus()));
app.get("/api/gcal/auth", (req, res) => res.json({ url: authUrl() }));
app.get("/api/gcal/callback", async (req, res) => {
  await finishAuth(String(req.query.code || ""), String(req.query.state || ""));
  res.redirect("/#/settings");
});
app.post("/api/gcal/labels", (req, res) => res.json(setLabels(req.body)));
app.post("/api/gcal/dry-run", async (req, res) => res.json(await dryRun()));
app.post("/api/gcal/enable", (req, res) =>
  res.json(setEnabled(!!req.body?.on)),
);
app.post("/api/gcal/sync", async (req, res) => {
  const c = req.body?.confirm;
  res.json(
    await sync({ confirm: c === "accept" || c === "reject" ? c : null }),
  );
});
app.get("/api/backup", async (req, res) => {
  const path = resolve(dataDir, `backup-${uid()}.sqlite`);
  await backup(db, path);
  res.download(path, `solos-${now().slice(0, 10)}.sqlite`, () => {
    unlink(path).catch(() => {});
  });
});
app.use("/api", (req, res) =>
  res.status(404).json({ error: "경로를 찾을 수 없습니다." }),
);
app.use(express.static(resolve("dist")));
app.get("/{*path}", (req, res) => res.sendFile(resolve("dist/index.html")));
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({
    error: err.status
      ? err.message
      : "저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
  });
});
export function startServer() {
  bootstrap();
  purgeTrash();
  setInterval(purgeTrash, 6 * 3600000).unref();
  setInterval(() => tick().catch((e) => console.error("push:", e)), 60000);
  setInterval(() => sync().catch(() => {}), 5 * 60000);
  const listenPort = port();
  const server = app.listen(listenPort, "127.0.0.1", () =>
    console.log("solos listening on 127.0.0.1:" + listenPort),
  );
  attachTerminal(server);
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer();
}
