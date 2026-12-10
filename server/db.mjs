import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { expandHome, resolveDataDir } from "./config.mjs";

export const dataDir = resolveDataDir();
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
export const dbPath = resolve(dataDir, "workspace.sqlite");
export const db = new DatabaseSync(dbPath);
db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");

// [id, 이름, 색, 구글 캘린더 colorId]. 색은 캘린더 라벨 색과 같다.
export const defaultAreas = [
  ["career", "커리어", "#F4511E", "6"],
  ["research", "연구", "#039BE5", "7"],
  ["school", "학교", "#F6BF26", "5"],
  ["study", "공부", "#3F51B5", "9"],
  ["project", "프로젝트", "#8E24AA", "3"],
  ["money", "돈", "#0B8043", "10"],
  ["health", "외모/건강", "#E67C73", "4"],
  ["life", "생활", "#616161", "8"],
];

export const defaultAreasEn = [
  ["career", "Career", "#F4511E", "6"],
  ["research", "Research", "#039BE5", "7"],
  ["school", "School", "#F6BF26", "5"],
  ["study", "Study", "#3F51B5", "9"],
  ["project", "Projects", "#8E24AA", "3"],
  ["money", "Finance", "#0B8043", "10"],
  ["health", "Health", "#E67C73", "4"],
  ["life", "Life", "#616161", "8"],
];

// 환경변수 SOLOS_AREAS(JSON 문자열 또는 JSON 파일 경로)로 초기 카테고리를 바꿀 수 있다.
export function loadInitialAreas(
  raw = process.env.SOLOS_AREAS,
  lang = process.env.SOLOS_LANG || "ko",
) {
  if (!raw?.trim())
    return String(lang).toLowerCase().startsWith("en")
      ? defaultAreasEn
      : defaultAreas;
  const trimmed = raw.trim();
  const expanded = expandHome(trimmed);
  const src =
    trimmed.startsWith("[") || !existsSync(expanded)
      ? trimmed
      : readFileSync(expanded, "utf8");
  const parsed = JSON.parse(src);
  if (!Array.isArray(parsed) || !parsed.length)
    throw new Error("SOLOS_AREAS는 비어 있지 않은 JSON 배열이어야 합니다.");
  const seenId = new Set(),
    seenName = new Set();
  return parsed.map((entry, idx) => {
    const [id, name, color, gcalColorId] = Array.isArray(entry)
      ? entry
      : [entry?.id, entry?.name, entry?.color, entry?.gcal_color_id];
    if (typeof id !== "string" || !/^[a-z0-9_-]{1,32}$/i.test(id))
      throw new Error(`SOLOS_AREAS[${idx}]의 id가 올바르지 않습니다.`);
    if (typeof name !== "string" || !name.trim() || name.length > 40)
      throw new Error(`SOLOS_AREAS[${idx}]의 이름이 올바르지 않습니다.`);
    const cleanName = name.trim();
    if (seenId.has(id) || seenName.has(cleanName))
      throw new Error(`SOLOS_AREAS[${idx}]에 중복된 id 또는 이름이 있습니다.`);
    seenId.add(id);
    seenName.add(cleanName);
    const cleanColor =
      typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color)
        ? color
        : "#9a9a90";
    const cleanGcal =
      gcalColorId != null && /^(?:[1-9]|10|11)$/.test(String(gcalColorId))
        ? String(gcalColorId)
        : null;
    return [id, cleanName, cleanColor, cleanGcal];
  });
}

export const areas = defaultAreas;

const steps = [
  // v1: 초기 스키마.
  () => {
    db.exec(`
CREATE TABLE areas(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL,
  color TEXT NOT NULL DEFAULT '#9a9a90',
  gcal_color_id TEXT
);
CREATE TABLE projects(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  color TEXT NOT NULL DEFAULT '#758d70',
  area_id TEXT REFERENCES areas(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE tasks(
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  area_id TEXT REFERENCES areas(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'task',
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT NOT NULL DEFAULT 'normal',
  due_date TEXT,
  start_at TEXT,
  end_at TEXT,
  start_date TEXT,
  end_date TEXT,
  next_check TEXT,
  links TEXT NOT NULL DEFAULT '[]',
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE notes(
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE gcal_links(
  item_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL UNIQUE,
  etag TEXT,
  remote_updated TEXT,
  synced_at TEXT NOT NULL,
  readonly INTEGER NOT NULL DEFAULT 0,
  color_id TEXT,
  label_id TEXT
);
CREATE TABLE sync_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  direction TEXT NOT NULL,
  action TEXT NOT NULL,
  item_id TEXT,
  event_id TEXT,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE TABLE push_subscriptions(
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE messages(
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE TABLE message_files(
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX tasks_project ON tasks(project_id);
CREATE INDEX tasks_area ON tasks(area_id);
CREATE INDEX tasks_deleted ON tasks(deleted_at);
CREATE INDEX message_files_message ON message_files(message_id);
`);
    const insertArea = db.prepare(
      "INSERT INTO areas(id,name,sort,color,gcal_color_id) VALUES(?,?,?,?,?)",
    );
    const initial = loadInitialAreas();
    initial.forEach(([id, name, color, gcalColorId], i) => {
      insertArea.run(id, name, i + 1, color, gcalColorId);
    });
  },
];

function migrate() {
  const from = db.prepare("PRAGMA user_version").get().user_version;
  if (from >= steps.length) return;
  db.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE");
  try {
    for (let v = from; v < steps.length; v++) steps[v]();
    db.exec(`PRAGMA user_version=${steps.length}`);
    if (db.prepare("PRAGMA foreign_key_check").all().length)
      throw new Error("마이그레이션 후 외래 키가 맞지 않습니다.");
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  } finally {
    db.exec("PRAGMA foreign_keys=ON");
  }
}
migrate();

export const now = () => new Date().toISOString();
export const uid = () => randomUUID();
export function transaction(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
const TRASH_DAYS = 30;
export function purgeTrash(at = Date.now()) {
  const cutoff = new Date(at - TRASH_DAYS * 86400000).toISOString();
  return db
    .prepare("DELETE FROM tasks WHERE deleted_at IS NOT NULL AND deleted_at<?")
    .run(cutoff).changes;
}
export function bootstrap() {
  if (db.prepare("SELECT value FROM meta WHERE key=?").get("initialized"))
    return;
  db.prepare("INSERT INTO meta VALUES(?,?)").run("initialized", now());
}
