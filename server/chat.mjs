// 채팅. tmux 세션에서 도는 에이전트(agy·claude·codex)의 대화 기록 원본을 읽어 최근 메시지만 준다.
// tmux에 붙지 않으니 긴 세션도 화면 전체를 다시 그리지 않는다. 기록 원본은 읽기만 한다.
// 보내기는 tmux 버퍼로 입력줄에 붙여 넣고 Enter를 친다(셸을 거치지 않는다).
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { open, readdir, readFile, readlink, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";
import { env, fail, listSessions, run, sock } from "./term.mjs";

// 기록 폴더(~/.gemini, ~/.claude, ~/.codex)의 위치. 테스트는 가짜 폴더를 준다.
const home = () => process.env.SOLOS_CHAT_HOME || homedir();
const AGENTS = ["agy", "claude", "codex"];
const MAX_TEXT = 40000, // 한 메시지 글자 수
  MAX_NOTE = 2000, // 진행 메모 하나
  MAX_NOTES = 30, // 진행 메모 개수
  MAX_SEND = 64 * 1024;
const cut = (s, n) => (s.length > n ? s.slice(0, n) + "\n…" : s);
const target = (name) => ["-t", "=" + name + ":"];
const tmux = (args, opts = {}) =>
  run("tmux", [...sock(), ...args], { env: env(), ...opts });
const IS_LINUX = process.platform === "linux";

// ── 세션 → 에이전트 프로세스 ─────────────────────────────

// 세션의 지금 창·pane. 세션이 없으면 404(known이면 목록에서 막 본 이름이라 다시 확인하지 않는다).
async function pane(name, known = false) {
  if (!known && !(await listSessions()).some((s) => s.name === name))
    throw fail("세션이 없어요.", 404);
  const { stdout } = await tmux([
    "display-message",
    "-p",
    ...target(name),
    "#{pane_pid}\t#{pane_current_command}\t#{pane_in_mode}",
  ]);
  const [pid, cmd = "", mode = "0"] = stdout.trim().split("\t");
  return { pid: Number(pid), cmd, inMode: mode === "1" };
}

async function comm(pid) {
  if (IS_LINUX) {
    return readFile(`/proc/${pid}/comm`, "utf8").then(
      (s) => s.trim(),
      () => "",
    );
  }
  try {
    const { stdout } = await run("ps", ["-o", "comm=", "-p", String(pid)], {
      timeout: 1000,
    });
    return basename(stdout.trim());
  } catch {
    return "";
  }
}

async function children(pid) {
  if (IS_LINUX) {
    const tasks = await readdir(`/proc/${pid}/task`).catch(() => []);
    const out = [];
    for (const t of tasks) {
      const s = await readFile(
        `/proc/${pid}/task/${t}/children`,
        "utf8",
      ).catch(() => "");
      out.push(...s.split(/\s+/).filter(Boolean).map(Number));
    }
    return out;
  }
  try {
    const { stdout } = await run("pgrep", ["-P", String(pid)], {
      timeout: 1000,
    });
    return stdout.split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

// pane 프로세스(보통 셸)와 그 아래 3단계까지에서 처음 만나는 에이전트.
export async function findAgent(panePid) {
  let level = [panePid];
  for (let depth = 0; depth < 4 && level.length; depth++) {
    const next = [];
    for (const pid of level) {
      const c = await comm(pid);
      if (AGENTS.includes(c)) return { app: c, pid };
      if (depth < 3) next.push(...(await children(pid)));
    }
    level = next;
  }
  return null;
}

async function openFiles(pid) {
  if (IS_LINUX) {
    const dir = `/proc/${pid}/fd`;
    const fds = await readdir(dir).catch(() => []);
    const out = await Promise.all(
      fds.map((fd) => readlink(`${dir}/${fd}`).catch(() => "")),
    );
    return out.filter((t) => t && !t.endsWith(" (deleted)"));
  }
  try {
    const { stdout } = await run("lsof", ["-Fn", "-p", String(pid)], {
      timeout: 2000,
      maxBuffer: 4 << 20,
    });
    return stdout
      .split("\n")
      .filter((l) => l.startsWith("n/"))
      .map((l) => l.slice(1));
  } catch {
    return [];
  }
}
const exists = (p) =>
  stat(p).then(
    (s) => s.isFile(),
    () => false,
  );

// 에이전트 → 대화 기록 파일. 못 찾으면 null.
export async function transcriptFor({ app, pid }) {
  const h = home();
  if (app === "agy") {
    const cid = (await openFiles(pid))
      .map(
        (t) =>
          t.match(
            /\/antigravity-cli\/presence\/([0-9a-f-]{8,64})\.lock$/i,
          )?.[1],
      )
      .find(Boolean);
    if (!cid) return null;
    const dir = join(
      h,
      ".gemini/antigravity-cli/brain",
      cid,
      ".system_generated/logs",
    );
    const file = join(dir, "transcript.jsonl");
    return (await exists(file))
      ? { app, file, full: join(dir, "transcript_full.jsonl") }
      : null;
  }
  if (app === "claude") {
    let s;
    try {
      s = JSON.parse(
        await readFile(join(h, ".claude/sessions", `${pid}.json`), "utf8"),
      );
    } catch {
      return null;
    }
    if (
      !/^[0-9a-f-]{8,64}$/i.test(s?.sessionId || "") ||
      typeof s.cwd !== "string"
    )
      return null;
    const projects = join(h, ".claude/projects");
    let file = join(
      projects,
      s.cwd.replace(/[^A-Za-z0-9]/g, "-"),
      s.sessionId + ".jsonl",
    );
    // 경로가 아주 길면 폴더 이름이 줄어들 수 있어 한 번 찾아본다.
    if (!(await exists(file))) {
      file = null;
      for (const d of await readdir(projects).catch(() => [])) {
        const f = join(projects, d, s.sessionId + ".jsonl");
        if (await exists(f)) {
          file = f;
          break;
        }
      }
    }
    return file ? { app, file, status: s.status } : null;
  }
  if (app === "codex") {
    // 하위 에이전트 기록도 같이 열려 있을 수 있다. 가장 먼저 시작한 것이 본 대화다.
    const root = join(h, ".codex/sessions") + sep;
    const file = (await openFiles(pid))
      .filter((t) => t.startsWith(root) && /\/rollout-[^/]+\.jsonl$/.test(t))
      .sort((a, b) => basename(a).localeCompare(basename(b)))[0];
    return file ? { app, file } : null;
  }
  return null;
}

// 화면 맨 아래 몇 줄의 작업 중 표시. 크기를 바꾸지 않고 지금 화면만 읽는다.
const busyIn = (screen) =>
  /esc to (interrupt|cancel)/i.test(
    screen
      .split("\n")
      .filter((l) => l.trim())
      .slice(-10)
      .join("\n"),
  );
async function paneBusy(name) {
  try {
    const { stdout } = await tmux(["capture-pane", "-p", ...target(name)], {
      maxBuffer: 4 << 20,
    });
    return busyIn(stdout);
  } catch {
    return false;
  }
}

// 세션 하나의 채팅 정보. app은 agy|claude|codex|shell.
export async function chatInfo(name, known = false) {
  const p = await pane(name, known);
  const agent = await findAgent(p.pid);
  if (!agent)
    return { app: "shell", chatReady: false, busy: false, src: null, pane: p };
  const src = await transcriptFor(agent).catch(() => null);
  const busy = (await paneBusy(name)) || src?.status === "busy";
  return { app: agent.app, chatReady: !!src, busy, src, pane: p };
}
const agentBusy = async (name, agent) =>
  (await paneBusy(name)) ||
  (await transcriptFor(agent).catch(() => null))?.status === "busy";

// ── 기록 읽기 ────────────────────────────────────────────

// 파일 끝(또는 end 바이트 앞)에서부터 한 줄씩 거꾸로. offset은 그 줄의 첫 바이트 위치.
export async function* backLines(file, end = null, chunk = 1 << 20) {
  const fh = await open(file, "r");
  try {
    const size = (await fh.stat()).size;
    let pos = end == null ? size : Math.max(0, Math.min(end, size));
    let rest = Buffer.alloc(0);
    while (pos > 0) {
      const n = Math.min(chunk, pos);
      pos -= n;
      const buf = Buffer.alloc(n);
      await fh.read(buf, 0, n, pos);
      const data = rest.length ? Buffer.concat([buf, rest]) : buf;
      let i = data.length;
      for (
        let nl = data.lastIndexOf(10, i - 1);
        nl >= 0;
        nl = data.lastIndexOf(10, i - 1)
      ) {
        if (nl + 1 < i)
          yield { offset: pos + nl + 1, line: data.subarray(nl + 1, i) };
        i = nl;
        if (i === 0) break;
      }
      rest = data.subarray(0, i);
    }
    if (rest.length) yield { offset: 0, line: rest };
  } finally {
    await fh.close();
  }
}

// 사람이 친 게 아닌 입력(알림·명령 출력·스킬 본문·compact 요약·지침 주입 등).
const SYSTEM_INPUT =
  /^(?:<(?:task-notification|command-(?:name|message|args)|local-command-(?:stdout|stderr|caveat)|bash-(?:input|stdout|stderr)|user-prompt-submit-hook|system-reminder|SYSTEM_MESSAGE|environment_context|user_instructions|turn_aborted|subagent_notification|cross-session-message)\b|Caveat: |Base directory for this skill|This session is being continued from a previous conversation|\[Request interrupted by user|# AGENTS\.md instructions|The following is a <SYSTEM_MESSAGE>|Another Claude session sent a message)/;
const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const userText = (t) => {
  const s = String(t || "")
    .replace(REMINDER, "")
    .trim();
  return SYSTEM_INPUT.test(s) ? "" : s;
};

// agy: <USER_REQUEST> 안쪽만. 덧붙은 <ADDITIONAL_METADATA> 등은 버린다.
function agyRequest(c) {
  const m = String(c || "").match(
    /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/,
  );
  if (m) return m[1];
  return String(c || "").replace(/<([A-Z_]+)>[\s\S]*?<\/\1>/g, "");
}

// 한 줄 → 이벤트들. {k:"user",text,at,images} | {k:"text",text,at} | {k:"tools",n}
async function events(src, line, offset, ctx) {
  // 큰 도구 출력 줄은 풀지 않고 건너뛴다(내용이 JSON 문자열 안이면 따옴표가 \"라 오인하지 않는다).
  const has = (s) => line.includes(s);
  if (src.app === "agy") {
    if (
      has('"type":"GENERIC"') ||
      has('"type":"SYSTEM_MESSAGE"') ||
      has('"type":"CHECKPOINT"')
    )
      return [];
  } else if (src.app === "claude") {
    if (
      !has('"type":"user"') &&
      !has('"type":"assistant"') &&
      !has('"queued_command"')
    )
      return [];
    if (has('"type":"tool_result"') && has('"type":"user"')) return [];
  } else if (src.app === "codex") {
    if (!has('"type":"response_item"') || has('_call_output"')) return [];
  }
  let r;
  try {
    r = JSON.parse(line.toString("utf8"));
  } catch {
    return []; // 쓰는 중인 마지막 줄 등
  }
  if (src.app === "agy") return agyEvents(src, r, offset, ctx);
  if (src.app === "claude") return claudeEvents(r);
  return codexEvents(r);
}

async function agyEvents(src, r, offset, ctx) {
  const at = r.created_at || null;
  if (
    (r.type === "USER_INPUT" || r.type === "PLANNER_RESPONSE") &&
    Array.isArray(r.truncated_fields) &&
    r.truncated_fields.includes("content")
  )
    r = (await ctx.fullLine(src, offset, r)) || r;
  if (r.type === "USER_INPUT") {
    const text = userText(agyRequest(r.content));
    const images = Array.isArray(r.media) ? r.media.length : 0;
    return text || images ? [{ k: "user", text, at, images }] : [];
  }
  if (r.type === "PLANNER_RESPONSE") {
    const out = [];
    if (typeof r.content === "string" && r.content.trim())
      out.push({ k: "text", text: r.content.trim(), at });
    if (r.tool_calls)
      out.push({
        k: "tools",
        n: Array.isArray(r.tool_calls) ? r.tool_calls.length : 1,
      });
    return out;
  }
  if (r.type === "ERROR_MESSAGE" && typeof r.content === "string")
    return [{ k: "text", text: "⚠ " + cut(r.content.trim(), 500), at }];
  return [];
}

function blocksText(c) {
  if (typeof c === "string") return { text: c, images: 0 };
  if (!Array.isArray(c)) return { text: "", images: 0 };
  return {
    text: c
      .filter((b) => b?.type === "text" && typeof b.text === "string")
      .map((b) => b.text)
      .join("\n"),
    images: c.filter((b) => b?.type === "image").length,
  };
}

function claudeEvents(r) {
  if (r.isSidechain) return [];
  const at = r.timestamp || null;
  if (r.type === "user") {
    if (r.isMeta || r.isCompactSummary || r.isVisibleInTranscriptOnly)
      return [];
    const c = r.message?.content;
    if (Array.isArray(c) && c.some((b) => b?.type === "tool_result")) return [];
    const { text, images } = blocksText(c);
    const t = userText(text);
    return t || (images && !SYSTEM_INPUT.test(text.trim()))
      ? [{ k: "user", text: t, at, images }]
      : [];
  }
  if (r.type === "attachment") {
    // 작업 중에 친 입력은 줄이 따로 없이 중간에 끼어든다.
    const a = r.attachment;
    if (a?.type !== "queued_command" || a.commandMode !== "prompt") return [];
    if (a.origin?.kind && a.origin.kind !== "human") return [];
    const { text, images } = blocksText(a.prompt);
    const t = userText(text);
    return t || images
      ? [{ k: "user", text: t, at: a.timestamp || at, images }]
      : [];
  }
  if (r.type === "assistant") {
    const out = [];
    for (const b of Array.isArray(r.message?.content)
      ? r.message.content
      : []) {
      if (
        b?.type === "text" &&
        typeof b.text === "string" &&
        b.text.trim() &&
        b.text.trim() !== "(no content)"
      )
        out.push({ k: "text", text: b.text.trim(), at });
      else if (b?.type === "tool_use" || b?.type === "server_tool_use")
        out.push({ k: "tools", n: 1 });
    }
    return out;
  }
  return [];
}

const WRAPPED = /^<([a-z_]+)>[\s\S]*<\/\1>$/; // codex가 통째로 감싸 넣는 맥락(<environment_context> 등)
function codexEvents(r) {
  const p = r.payload || {};
  const at = r.timestamp || null;
  if (p.type === "message") {
    const blocks = Array.isArray(p.content) ? p.content : [];
    if (p.role === "user") {
      const parts = blocks
        .filter((b) => b?.type === "input_text" && typeof b.text === "string")
        .map((b) => b.text.trim())
        .filter((t) => t && !WRAPPED.test(t));
      const text = userText(parts.join("\n"));
      const images = blocks.filter((b) => b?.type === "input_image").length;
      return text || images ? [{ k: "user", text, at, images }] : [];
    }
    if (p.role === "assistant") {
      const text = blocks
        .filter((b) => b?.type === "output_text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("\n")
        .trim();
      return text ? [{ k: "text", text, at }] : [];
    }
    return [];
  }
  if (p.type === "function_call" && p.name === "send_message_to_user_async") {
    try {
      const m = JSON.parse(p.arguments || "{}").message;
      if (typeof m === "string" && m.trim())
        return [{ k: "text", text: m.trim(), at }];
    } catch {}
    return [];
  }
  if (
    /^(function_call|custom_tool_call|local_shell_call|web_search_call|tool_search_call)$/.test(
      p.type || "",
    )
  )
    return [{ k: "tools", n: 1 }];
  return [];
}

// agy 잘린 줄 → transcript_full.jsonl의 같은 줄 번호. 줄 시작 위치를 파일 크기별로 기억한다.
const starts = new Map();
async function lineStarts(file) {
  const st = await stat(file);
  const c = starts.get(file);
  if (c && c.size === st.size && c.mtimeMs === st.mtimeMs) return c.list;
  if (st.size > 256 << 20) return null; // agy 기록은 보통 몇 MB. 너무 크면 채우지 않는다
  const buf = await readFile(file);
  const list = [0];
  for (
    let i = buf.indexOf(10);
    i >= 0 && i + 1 < buf.length;
    i = buf.indexOf(10, i + 1)
  )
    list.push(i + 1);
  starts.set(file, { size: st.size, mtimeMs: st.mtimeMs, list });
  if (starts.size > 20) starts.delete(starts.keys().next().value);
  return list;
}
async function fullLine(src, offset, short) {
  try {
    const a = await lineStarts(src.file);
    if (!a) return null;
    let lo = 0,
      hi = a.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (a[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    if (a[lo] !== offset) return null;
    const b = await lineStarts(src.full);
    if (!b || lo >= b.length) return null;
    const fh = await open(src.full, "r");
    try {
      const end = lo + 1 < b.length ? b[lo + 1] : (await fh.stat()).size;
      const buf = Buffer.alloc(end - b[lo]);
      await fh.read(buf, 0, buf.length, b[lo]);
      const r = JSON.parse(buf.toString("utf8"));
      // 같은 단계인지 확인한다.
      return r.step_index === short.step_index && r.type === short.type
        ? r
        : null;
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

// 최근 메시지 limit개(before가 있으면 그 바이트 앞에서). 답은 한 턴을 한 말풍선으로 묶는다:
// text는 그 턴의 마지막 글, notes는 앞선 진행 메모, toolCount는 도구 횟수.
export async function readMessages(src, { limit = 30, before = null } = {}) {
  const ctx = { fullLine };
  const out = []; // 최신 → 과거
  let acc = null,
    hasMore = false;
  const flush = () => {
    if (acc?.parts.length) {
      const [last, ...older] = acc.parts; // 거꾸로 모았으니 [0]이 마지막 글
      const notes = older
        .reverse()
        .slice(-MAX_NOTES)
        .map((t) => cut(t, MAX_NOTE));
      out.push({
        id: String(acc.start),
        role: "assistant",
        text: cut(last, MAX_TEXT),
        at: acc.at,
        ...(notes.length ? { notes } : {}),
        ...(acc.tools ? { toolCount: acc.tools } : {}),
      });
    }
    acc = null;
  };
  outer: for await (const { offset, line } of backLines(src.file, before)) {
    const evs = await events(src, line, offset, ctx);
    for (let i = evs.length - 1; i >= 0; i--) {
      const ev = evs[i];
      if (ev.k === "user") {
        flush();
        if (out.length >= limit) {
          hasMore = true;
          break outer;
        }
        out.push({
          id: String(offset),
          role: "user",
          text: cut(ev.text, MAX_TEXT),
          at: ev.at,
          ...(ev.images ? { images: ev.images } : {}),
        });
      } else {
        if (!acc) {
          if (out.length >= limit) {
            hasMore = true;
            break outer;
          }
          acc = { parts: [], tools: 0, at: null, start: offset };
        }
        acc.start = offset;
        if (ev.k === "text") {
          acc.parts.push(ev.text);
          acc.at ??= ev.at;
        } else acc.tools += ev.n;
      }
    }
  }
  if (!hasMore) flush();
  const messages = out.reverse();
  // 작업 중 입력이 나중에 보통 입력으로 한 번 더 남으면 하나만 둔다.
  const deduped = messages.filter(
    (m, i) =>
      !(
        m.role === "user" &&
        messages[i + 1]?.role === "user" &&
        messages[i + 1].text === m.text
      ),
  );
  return {
    messages: deduped,
    hasMore,
    nextBefore: hasMore && messages.length ? Number(messages[0].id) : null,
  };
}

const sourceOf = (file) =>
  createHash("sha1").update(file).digest("hex").slice(0, 12);

// GET /api/chat/:session/messages
export async function chatMessages(name, q = {}) {
  const info = await chatInfo(name);
  const base = {
    session: name,
    app: info.app,
    chatReady: info.chatReady,
    busy: info.busy,
  };
  if (!info.src)
    return {
      ...base,
      revision: null,
      source: null,
      hasMore: false,
      nextBefore: null,
      messages: [],
    };
  const st = await stat(info.src.file);
  const source = sourceOf(info.src.file),
    revision = `${source}-${st.size}`;
  const before = /^\d{1,15}$/.test(String(q.before ?? ""))
    ? Number(q.before)
    : null;
  // 바뀐 게 없으면 내용 없이 답한다(2초 폴링용).
  if (before == null && q.revision && q.revision === revision)
    return { ...base, revision, source, unchanged: true };
  const n = Number(q.limit);
  const limit = Number.isInteger(n) && n > 0 ? Math.min(n, 100) : 30;
  const page = await readMessages(info.src, { limit, before });
  return { ...base, revision, source, ...page };
}

// ── 관제판 (GET /api/term/sessions) ──────────────────────

// 모든 세션의 지금 pane을 tmux 한 번으로. tmux 서버가 없으면 [].
async function activePanes() {
  const F = [
    "#{session_name}",
    "#{session_windows}",
    "#{session_attached}",
    "#{session_activity}",
    "#{window_active}#{pane_active}",
    "#{pane_pid}",
    "#{pane_current_command}",
    "#{pane_in_mode}",
    "#{pane_current_path}",
  ].join("\t");
  let stdout;
  try {
    ({ stdout } = await tmux(["list-panes", "-a", "-F", F]));
  } catch (e) {
    if (/no server running|error connecting/.test(e.stderr || "")) return [];
    throw e;
  }
  const out = [];
  for (const l of stdout.split("\n")) {
    const f = l.split("\t");
    if (f.length < 9 || f[4] !== "11") continue; // 지금 창의 지금 pane만
    const [name, windows, attached, activity, , pid, cmd, mode, ...path] = f;
    out.push({
      name,
      windows: Number(windows),
      attached: Number(attached),
      activity: new Date(Number(activity) * 1000).toISOString(),
      pane: {
        pid: Number(pid),
        cmd,
        inMode: mode === "1",
        path: path.join("\t"),
      },
    });
  }
  return out.sort((a, b) => b.activity.localeCompare(a.activity));
}

// 여러 세션 화면을 tmux 한 번으로 읽어 작업 중인지. 그 사이 세션이 없어지면
// 묶음 전체가 실패하므로 그때는 하나씩 다시 읽는다.
async function panesBusy(names) {
  const out = new Map();
  for (let i = 0; i < names.length; i += 40) {
    const part = names.slice(i, i + 40);
    const mark = "@@solos-" + randomUUID();
    const args = [];
    part.forEach((n, j) =>
      args.push(
        "display-message",
        "-p",
        `${mark} ${j}`,
        ";",
        "capture-pane",
        "-p",
        ...target(n),
        ";",
      ),
    );
    args.pop();
    try {
      const { stdout } = await tmux(args, { maxBuffer: 32 << 20 });
      const seg = stdout.split(new RegExp(`^${mark} (\\d+)$`, "m"));
      for (let k = 1; k + 1 < seg.length; k += 2)
        out.set(part[Number(seg[k])], busyIn(seg[k + 1]));
    } catch {
      await Promise.all(part.map(async (n) => out.set(n, await paneBusy(n))));
    }
  }
  return out;
}

// 마크다운 → 평문 줄들. 코드 블록·표 구분선·가로줄은 빼고 기호를 벗긴다.
export function plainLines(md) {
  const out = [];
  let fence = null;
  for (const raw of String(md || "").split("\n")) {
    const f = raw.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length)
        fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    let l = raw.trim();
    if (!l || /^([-*_]\s*){3,}$/.test(l)) continue;
    if (/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l)) continue;
    if (l.startsWith("|"))
      l = l
        .replace(/^\||\|$/g, "")
        .split(/(?<!\\)\|/)
        .map((c) => c.trim())
        .filter(Boolean)
        .join(" · ");
    l = l
      .replace(/^#{1,6}\s+/, "")
      .replace(/^(>\s?)+/, "")
      .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, "")
      .replace(/^(\d{1,3})[.)]\s+/, "$1. ")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()]*\))*\)/g, "$1")
      .replace(/`+([^`]*)`+/g, "$1")
      .replace(/(\*\*|__)(?=\S)(.+?)\1/g, "$2")
      .replace(/~~(?=\S)(.+?)~~/g, "$1")
      .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)\*(?!\w)/g, "$1$2")
      .replace(/\*\*/g, "")
      .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (l) out.push(l);
  }
  return out;
}

const NUM = /^(\d{1,3})\. /;
const ASK =
  /[?？]\s*["'”’)]?$|할까요|할까\?|골라|정해\s?주|선택해|알려\s?줘|알려\s?주세요|진행할까|어떻게 할|확인해\s?주|\b(?:let me know|which (?:one|option)|should i|would you like|please confirm|choose)\b/i;
// 질문·선택지 단서(답 대기 판정). 코드·주소 안의 ?는 세지 않는다.
const CUE =
  /[?？]|골라|할까요|할까|정해|선택|알려\s?줘|알려\s?주|진행할까|확인해|어떻게|\b(?:let me know|which (?:one|option)|should i|would you like|please confirm|do you want)\b/i;
export function hasCue(md) {
  const lines = plainLines(String(md || "").replace(/`[^`\n]+`/g, "")).map(
    (l) => l.replace(/\bhttps?:\/\/\S+/g, ""),
  );
  if (lines.some((l) => /^1\. /.test(l)) && lines.some((l) => /^2\. /.test(l)))
    return true;
  return lines.some((l) => CUE.test(l));
}

// 다른 에이전트 알림에 "회신 불필요"로 답한 것은 내 답을 기다리는 게 아니다.
const NO_REPLY =
  /회신\s?불필요|회신(은|이)?\s?필요\s?없|답장\s?불필요|답장(은|이)?\s?필요\s?없|no (?:reply|response) needed/i;
export const noReply = (md) => NO_REPLY.test(String(md || ""));

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
// 미리보기: 질문 줄을 앞에, 번호 선택지는 한 줄로 줄여 뒤에. 질문이 없으면 첫 문장 + 선택지.
export function previewOf(md, max = 180) {
  const lines = plainLines(md);
  if (!lines.length) return "";
  const items = lines.filter((l) => NUM.test(l));
  const prose = lines.filter((l) => !NUM.test(l));
  const ask = [...prose].reverse().find((l) => ASK.test(l));
  // 짧은 제목(결과·요약 등)은 첫 문장으로 치지 않는다.
  const lead = prose.find((l) => l.length >= 8) || prose[0];
  // 질문 뒤에 번호 목록이 있으면 그것이 선택지다(앞쪽 다른 번호 목록 말고).
  const after = ask
    ? lines.slice(lines.lastIndexOf(ask) + 1).filter((l) => NUM.test(l))
    : [];
  const pick = after.length >= 2 ? after : items;
  const parts = [ask || lead];
  if (pick.length >= 2)
    parts.push(
      pick
        .slice(0, 4)
        .map((l) => clip(l.replace(NUM, "$1) "), 40))
        .join(" · "),
    );
  else if (ask && lead && lead !== ask) parts.push(lead);
  else if (items.length) parts.push(items[0]);
  return clip(parts.filter(Boolean).join("\n"), max);
}

const isoOf = (at) => {
  const d = at ? new Date(at) : null;
  return d && !isNaN(d) ? d.toISOString() : null;
};

// 기록 끝에서 마지막 답까지만 거꾸로 읽는다(최근 두 메시지). 너무 멀면 그만.
const SCAN_MAX = 64 << 20;
async function lastTurn(src, st) {
  const ctx = { fullLine };
  let mine = null,
    reply = null,
    read = 0;
  outer: for await (const { offset, line } of backLines(src.file)) {
    if ((read += line.length + 1) > SCAN_MAX) break;
    const evs = await events(src, line, offset, ctx);
    for (let i = evs.length - 1; i >= 0; i--) {
      const ev = evs[i];
      if (ev.k === "tools") continue;
      if (ev.k === "text") {
        reply = ev;
        break outer;
      }
      if (!mine) mine = ev;
      else if (ev.text !== mine.text) break outer; // 최근 두 메시지가 다 내 말
    }
  }
  const last = mine || reply;
  const userPreview = (m) =>
    clip(
      plainLines(m.text).join(" ") || (m.images ? `🖼 ${m.images}` : ""),
      180,
    );
  return {
    lastRole: mine ? "user" : reply ? "assistant" : null,
    lastAt: last ? isoOf(last.at) || st.mtime.toISOString() : null,
    preview: reply ? previewOf(reply.text) : mine ? userPreview(mine) : "",
    previewRole: reply ? "assistant" : mine ? "user" : null,
    cue: !mine && !!reply && hasCue(reply.text),
    quiet: !mine && !!reply && noReply(reply.text),
  };
}

// 요약은 (기록 경로, mtime, 크기)가 같으면 다시 읽지 않는다.
const summaries = new Map();
export const summaryStats = { hit: 0, miss: 0 };
async function summary(src) {
  const st = await stat(src.file);
  const c = summaries.get(src.file);
  summaries.delete(src.file);
  if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) {
    summaryStats.hit++;
    summaries.set(src.file, c);
    return c.p;
  }
  summaryStats.miss++;
  const p = lastTurn(src, st);
  summaries.set(src.file, { mtimeMs: st.mtimeMs, size: st.size, p });
  p.catch(() => summaries.delete(src.file));
  if (summaries.size > 200) summaries.delete(summaries.keys().next().value);
  return p;
}

const HOUR = 3600e3;
// 작업 중 → busy. 마지막이 에이전트 답이고 72시간 안이며 질문·선택지가 있거나 2시간 안이면 waiting
// (답이 "회신 불필요"면 대기).
export function sessionState(
  { busy, chatReady, lastRole, lastAt, cue, quiet },
  now = Date.now(),
) {
  if (busy) return "busy";
  if (!chatReady || lastRole !== "assistant" || quiet) return "idle";
  const age = now - Date.parse(lastAt);
  if (!(age <= 72 * HOUR)) return "idle";
  return cue || age <= 2 * HOUR ? "waiting" : "idle";
}

// /home/user/a/b → ~/a/b. 길면 끝 두 단계.
export function shortPath(p, home = homedir()) {
  if (!p) return null;
  let s =
    p === home
      ? "~"
      : p.startsWith(home + "/")
        ? "~" + p.slice(home.length)
        : p;
  if (s.length > 32) {
    const parts = s.split("/").filter(Boolean);
    if (parts.length > 2) s = "…/" + parts.slice(-2).join("/");
  }
  return s;
}

const RANK = { waiting: 0, busy: 1, idle: 2 };
// 터미널 목록(관제판). 기존 필드에 app·chatReady·busy·state·preview 등을 붙인다.
// 세션 하나가 실패해도 그 세션만 셸로 보고 나머지는 그대로.
export async function listChatSessions() {
  const panes = await activePanes();
  const rows = await Promise.all(
    panes.map(async ({ pane: p, ...s }) => {
      const base = { ...s, app: "shell", chatReady: false, busy: false };
      try {
        const agent = await findAgent(p.pid);
        if (!agent) return { s: base, p };
        const src = await transcriptFor(agent).catch(() => null);
        return {
          s: { ...base, app: agent.app, chatReady: !!src },
          p,
          agent,
          src,
        };
      } catch {
        return { s: base, p };
      }
    }),
  );
  const busy = await panesBusy(
    rows.filter((r) => r.agent).map((r) => r.s.name),
  );
  const now = Date.now();
  const list = await Promise.all(
    rows.map(async ({ s, p, agent, src }) => {
      if (agent) s.busy = !!busy.get(s.name) || src?.status === "busy";
      const sum = src ? await summary(src).catch(() => null) : null;
      const lastRole = sum?.lastRole ?? null;
      const lastAt = sum?.lastAt || s.activity;
      return {
        ...s,
        state: sessionState(
          { ...s, lastRole, lastAt, cue: sum?.cue, quiet: sum?.quiet },
          now,
        ),
        preview: sum?.preview || "",
        previewRole: sum?.previewRole ?? null,
        lastRole,
        lastAt,
        cwd: shortPath(p.path),
      };
    }),
  );
  return list.sort(
    (a, b) => RANK[a.state] - RANK[b.state] || b.lastAt.localeCompare(a.lastAt),
  );
}

// ── 보내기·중단 ──────────────────────────────────────────

// 제어 문자(ESC 등)는 지운다. 괄호 붙여넣기를 빠져나가 키를 흉내 내지 못하게.
export function cleanText(t) {
  if (typeof t !== "string") throw fail("보낼 글을 입력해 주세요.");
  const s = t
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/^\n+|\s+$/g, "");
  if (!s.trim()) throw fail("보낼 글을 입력해 주세요.");
  if (Buffer.byteLength(s) > MAX_SEND)
    throw fail("64KB까지 보낼 수 있어요.", 413);
  return s;
}

// 지금 그 pane에서 에이전트가 돌 때만. 셸이면 글이 명령으로 실행되므로 거절한다.
async function livePane(name) {
  const p = await pane(name);
  const agent = await findAgent(p.pid);
  if (!agent)
    throw fail(
      "이 세션에서 에이전트가 돌고 있지 않아요. 터미널로 확인해 주세요.",
      409,
    );
  if (p.inMode)
    await tmux(["send-keys", ...target(name), "-X", "cancel"]).catch(() => {});
  return agent;
}

function loadBuffer(bufName, text) {
  return new Promise((resolve, reject) => {
    const p = spawn("tmux", [...sock(), "load-buffer", "-b", bufName, "-"], {
      env: env(),
      stdio: ["pipe", "ignore", "pipe"],
    });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(fail(err.trim() || "tmux에 넣지 못했어요.", 500)),
    );
    p.stdin.end(text);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 작업 중 "바로 보내기"의 끝 키. 글자는 send-keys 키 이름, 숫자는 그 사이 기다리는 ms.
//  claude: 작업 중 Enter는 큐 → Enter 뒤 chat:sendNow(Ctrl+X Ctrl+S)로 큐를 바로 보낸다.
//  codex: 작업 중 Enter가 곧 끼어들기(steer) → Enter만.
//  agy: 기본(Queue)은 Enter가 큐 → Enter 대신 alt+m(설정의 반대로 보내기). send-immediately면 Enter.
async function agyQueues() {
  const f = join(home(), ".gemini/antigravity-cli/settings.json");
  try {
    return (
      JSON.parse(await readFile(f, "utf8"))?.queuedMessages !==
      "send-immediately"
    );
  } catch {
    return true;
  }
}
async function steerKeys(app) {
  if (app === "claude") return ["Enter", 200, "C-x", 60, "C-s"];
  if (app === "agy" && (await agyQueues())) return ["M-m"];
  return ["Enter"];
}

// POST /api/chat/:session/send {text, immediate?}
export async function sendChat(name, text, immediate = false) {
  const s = cleanText(text);
  if (immediate == null) immediate = false;
  if (typeof immediate !== "boolean")
    throw fail("immediate는 true나 false여야 해요.");
  const agent = await livePane(name);
  // 바로 보내기는 지금 작업 중일 때만 키를 바꾼다. 쉬고 있으면 평소처럼 Enter만.
  const steered = immediate && (await agentBusy(name, agent));
  const keys = steered ? await steerKeys(agent.app) : ["Enter"];
  const buf = `solos-chat-${randomUUID().slice(0, 8)}`;
  await loadBuffer(buf, s);
  try {
    // -p: 앱이 원하면 괄호 붙여넣기로 한 번에. -d: 붙인 뒤 버퍼를 지운다.
    await tmux(["paste-buffer", "-p", "-d", "-b", buf, ...target(name)]);
  } catch (e) {
    await tmux(["delete-buffer", "-b", buf]).catch(() => {});
    throw e;
  }
  // 앱이 붙여넣기를 받아들일 시간을 준 뒤 Enter(바로 보내기면 앱별 키).
  await sleep(Math.min(1500, 250 + s.length / 20));
  for (const k of keys)
    if (typeof k === "number") await sleep(k);
    else await tmux(["send-keys", ...target(name), k]);
  const arrow = steered ? "⚡→" : "→";
  console.log(
    `chat: ${arrow} ${name} (${agent.app}, ${Buffer.byteLength(s)}B)`,
  );
  return { ok: true, app: agent.app, immediate, steered };
}

// POST /api/chat/:session/interrupt — Esc 한 번(agy·claude·codex 모두 작업 중단).
export async function interruptChat(name) {
  const agent = await livePane(name);
  await tmux(["send-keys", ...target(name), "Escape"]);
  console.log(`chat: ⎋ ${name} (${agent.app})`);
  return { ok: true };
}
