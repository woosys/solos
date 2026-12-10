// 올린 파일. 폰에서 호스트로 보낸 사진·파일을 에이전트가 읽는다.
// 표 없이 data/uploads 폴더가 곧 기록이다.
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { dataDir } from "./db.mjs";
import { MAX_FILE, receive, serve } from "./inbox.mjs";

export const uploadsDir = resolve(dataDir, "uploads");
mkdirSync(uploadsDir, { recursive: true, mode: 0o700 });
const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

// 셸에서 그대로 쓸 수 있게 글자(한글 포함)·숫자·.-_ 말고는 _로 바꾼다.
export function safeName(name) {
  const n = basename(String(name || ""))
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}._-]/gu, "_")
    .replace(/^[.-]+/, "")
    .slice(-120);
  return n || "file";
}
const pad = (n) => String(n).padStart(2, "0");
const stamp = (d = new Date()) =>
  `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const info = (file) => {
  const path = resolve(uploadsDir, file),
    st = statSync(path);
  return {
    name: file,
    path,
    size: st.size,
    created_at: st.mtime.toISOString(),
  };
};

export async function saveUpload(name, stream, max = MAX_FILE, at = new Date()) {
  const base = `${stamp(at)}-${safeName(name)}`,
    ext = extname(base),
    stem = base.slice(0, base.length - ext.length);
  let file = base;
  for (
    let i = 2;
    existsSync(resolve(uploadsDir, file)) ||
    existsSync(resolve(uploadsDir, file + ".part"));
    i++
  )
    file = `${stem}-${i}${ext}`;
  await receive(stream, resolve(uploadsDir, file), max);
  return info(file);
}

export const listUploads = (limit = 100) =>
  readdirSync(uploadsDir)
    .filter((f) => !f.endsWith(".part"))
    .map(info)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, limit);

// 이름은 폴더 안 파일과 정확히 같아야 한다(다른 경로로 넘어가지 못하게).
function find(name) {
  if (
    typeof name !== "string" ||
    name.endsWith(".part") ||
    !readdirSync(uploadsDir).includes(name)
  )
    throw fail("파일을 찾을 수 없습니다.", 404);
  return resolve(uploadsDir, name);
}
export const serveUpload = (name, download, res) =>
  serve(res, find(name), name, download);
export const deleteUpload = (name) => rmSync(find(name));
