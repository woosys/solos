// 받은함. 에이전트가 보낸 메시지와 파일. 파일 내용은 data/files/<파일 id>에 둔다.
import { createWriteStream, mkdirSync, renameSync, rmSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { db, dataDir, now, uid } from "./db.mjs";
import { NOTICE_TTL, pushSettings, sendAll } from "./push.mjs";

const filesDir = resolve(dataDir, "files");
mkdirSync(filesDir, { recursive: true, mode: 0o700 });
const filePath = (id) => resolve(filesDir, id);
export const MAX_FILE = 200 * 1024 * 1024;
const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

// 화면에서 바로 열어도 되는 종류. solos와 같은 주소에서 열리니 HTML·SVG처럼
// 스크립트를 돌릴 수 있는 건 넣지 않는다. 나머지는 내려받기로만 준다.
const INLINE = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".json": "text/plain; charset=utf-8",
};

const files = (id) =>
  db
    .prepare(
      "SELECT id,name,size FROM message_files WHERE message_id=? ORDER BY rowid",
    )
    .all(id);
export function message(id) {
  const m = db.prepare("SELECT * FROM messages WHERE id=?").get(id);
  if (!m) throw fail("메시지를 찾을 수 없습니다.", 404);
  return { ...m, files: files(id) };
}
export const listMessages = (limit = 200) =>
  db
    .prepare("SELECT * FROM messages ORDER BY created_at DESC LIMIT ?")
    .all(limit)
    .map((m) => ({ ...m, files: files(m.id) }));
export const unread = () =>
  db.prepare("SELECT count(*) AS n FROM messages WHERE read_at IS NULL").get()
    .n;

export function createMessage(b) {
  if (typeof b?.title !== "string" || !b.title.trim() || b.title.length > 200)
    throw fail("제목을 1~200자로 적어 주세요.");
  if (b.body != null && (typeof b.body !== "string" || b.body.length > 20000))
    throw fail("본문은 20000자까지예요.");
  const id = uid();
  db.prepare("INSERT INTO messages VALUES(?,?,?,?,NULL)").run(
    id,
    b.title.trim(),
    b.body?.trim() || "",
    now(),
  );
  return message(id);
}

// 요청 본문을 그대로 파일로 받는다. 크기를 넘으면 중간에 끊고 지운다.
export async function addFile(messageId, name, stream, max = MAX_FILE) {
  message(messageId);
  const n = basename(String(name || "")).trim();
  if (!n || n.length > 200 || /[\x00-\x1f]/.test(n))
    throw fail("파일 이름을 확인해 주세요.");
  const id = uid();
  const size = await receive(stream, filePath(id), max);
  db.prepare("INSERT INTO message_files VALUES(?,?,?,?,?)").run(
    id,
    messageId,
    n,
    size,
    now(),
  );
  return { id, name: n, size };
}

// 스트림을 dest에 쓴다. 다 받은 뒤에만 제 이름으로 옮기고, 크기를 넘으면 끊고 지운다.
export async function receive(stream, dest, max = MAX_FILE) {
  const part = dest + ".part";
  let size = 0;
  const limit = new Transform({
    transform(chunk, enc, cb) {
      size += chunk.length;
      cb(size > max ? fail("파일은 200MB까지예요.", 413) : null, chunk);
    },
  });
  try {
    await pipeline(
      stream,
      limit,
      createWriteStream(part, { mode: 0o600, flags: "wx" }),
    );
  } catch (e) {
    rmSync(part, { force: true });
    throw e.status ? e : fail("파일을 받지 못했어요.");
  }
  renameSync(part, dest);
  return size;
}

export function setRead(id, read) {
  message(id);
  db.prepare("UPDATE messages SET read_at=? WHERE id=?").run(
    read ? now() : null,
    id,
  );
  return message(id);
}

export function deleteMessage(id) {
  for (const f of message(id).files) rmSync(filePath(f.id), { force: true });
  db.prepare("DELETE FROM message_files WHERE message_id=?").run(id);
  db.prepare("DELETE FROM messages WHERE id=?").run(id);
}

// 푸시를 누르면 그 메시지가 열린다. 받을 기기가 없어도 받은함에는 남는다.
export async function notifyMessage(id, send = sendAll) {
  const m = message(id),
    devices = pushSettings().devices;
  if (!devices) return { devices, sent: 0, removed: 0 };
  const body = [
    m.body.slice(0, 140),
    m.files.length ? `📎 파일 ${m.files.length}개` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const r = await send(
    { title: m.title, body, url: "/#/inbox/" + id, tag: "msg-" + id },
    { ttl: NOTICE_TTL },
  );
  return { devices, ...r };
}

export function sendFile(id, download, res) {
  const f = db.prepare("SELECT * FROM message_files WHERE id=?").get(id);
  if (!f) throw fail("파일을 찾을 수 없습니다.", 404);
  serve(res, filePath(f.id), f.name, download);
}

// 파일을 내준다. 화면에서 열어도 되는 종류(INLINE)만 inline, 나머지는 내려받기.
export function serve(res, path, name, download) {
  const type = INLINE[extname(name).toLowerCase()];
  const inline = !!type && !download;
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  res.setHeader("Content-Type", inline ? type : "application/octet-stream");
  res.setHeader(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
  );
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.sendFile(path);
}
