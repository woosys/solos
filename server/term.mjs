// 터미널. 휴대폰·브라우저에서 호스트의 tmux 세션에 붙어 AI 에이전트·셸을 쓴다.
// 할 수 있는 건 이미 있는 세션에 붙기와 새 세션 만들기뿐이다. 셸을 거치지 않고 tmux를 직접 부른다.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import pty from "node-pty";
import { WebSocketServer } from "ws";
import { originError, ownerError } from "./auth.mjs";

export const run = promisify(execFile);
// 테스트는 따로 둔 소켓(-f /dev/null)을 써서 실제 세션과 개인 ~/.tmux.conf 영향을 차단한다.
export const sock = () =>
  process.env.SOLOS_TMUX_SOCKET
    ? ["-f", "/dev/null", "-S", process.env.SOLOS_TMUX_SOCKET]
    : [];
export const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });
// solos 설정(소유자 계정 등)은 셸로 넘기지 않는다.
export const env = () => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !k.startsWith("SOLOS_") && k !== "PORT",
    ),
  ),
  TERM: "xterm-256color",
  LANG: process.env.LANG || "C.UTF-8",
});
const clamp = (x, lo, hi, d) => {
  const n = Math.round(Number(x));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

export async function listSessions() {
  try {
    const { stdout } = await run(
      "tmux",
      [
        ...sock(),
        "list-sessions",
        "-F",
        "#{session_name}\t#{session_windows}\t#{session_attached}\t#{session_activity}",
      ],
      { env: env() },
    );
    return stdout
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        const [name, windows, attached, activity] = l.split("\t");
        return {
          name,
          windows: Number(windows),
          attached: Number(attached),
          activity: new Date(Number(activity) * 1000).toISOString(),
        };
      })
      .sort((a, b) => b.activity.localeCompare(a.activity));
  } catch (e) {
    // tmux 서버가 없으면 세션도 없다.
    if (/no server running|error connecting/.test(e.stderr || "")) return [];
    throw e;
  }
}

// 글자(한글 포함)·숫자·-·_만. tmux에서 뜻이 있는 . : 와 공백은 받지 않는다.
export const NAME = /^[\p{L}\p{N}_-]{1,40}$/u;
export async function createSession(name) {
  if (typeof name !== "string" || !NAME.test(name))
    throw fail("세션 이름은 글자·숫자·-·_로 40자까지예요.");
  if ((await listSessions()).some((s) => s.name === name))
    throw fail("이미 있는 세션이에요.", 409);
  // Linux systemd 환경에서는 서비스 밖(systemd 사용자 유닛)에서 만든다. tmux 서버가 없을 때
  // 서비스 안에서 띄우면 서비스를 재시작할 때 tmux 서버와 모든 세션이 같이 죽는다.
  let tmuxBin;
  try {
    const { stdout } = await run("sh", ["-c", "command -v tmux"], {
      env: env(),
    });
    tmuxBin = stdout.trim();
  } catch {
    throw fail(
      "tmux가 설치되어 있지 않아요. (Ubuntu/WSL: sudo apt install tmux · macOS: brew install tmux)",
      500,
    );
  }
  if (!tmuxBin)
    throw fail(
      "tmux가 설치되어 있지 않아요. (Ubuntu/WSL: sudo apt install tmux · macOS: brew install tmux)",
      500,
    );
  const tmuxArgs = [
    ...sock(),
    "new-session",
    "-d",
    "-s",
    name,
    "-c",
    homedir(),
  ];
  let created = false;
  if (process.platform === "linux") {
    try {
      await run(
        "systemd-run",
        [
          "--user",
          "--quiet",
          "--collect",
          "-p",
          "Type=forking",
          `--setenv=LANG=${env().LANG}`,
          tmuxBin,
          ...tmuxArgs,
        ],
        { env: env() },
      );
      created = true;
    } catch (e) {
      if (
        e.code !== "ENOENT" &&
        !/Failed to connect to bus|System has not been booted with systemd|No medium found/i.test(
          e.stderr || e.message || "",
        )
      )
        throw e;
    }
  }
  if (!created) await run(tmuxBin, tmuxArgs, { env: env() });
  const s = (await listSessions()).find((s) => s.name === name);
  if (!s) throw fail("세션을 만들지 못했어요.", 500);
  return s;
}

// 복사 화면용 글자. -J: tmux가 화면 폭에서 자른 줄은 잇는다. 전체 화면 앱(Claude Code 등)은
// tmux 기록이 없어 지금 화면만 나온다. cols·app은 줄 잇기에 쓴다(앱마다 줄 바꾸는 방식이 다르다).
export async function capture(name) {
  if (!(await listSessions()).some((s) => s.name === name))
    throw fail("세션이 없어요.", 404);
  const t = ["-t", "=" + name + ":"];
  const [{ stdout: text }, { stdout: info }] = await Promise.all([
    run("tmux", [...sock(), "capture-pane", "-p", "-J", "-S", "-2000", ...t], {
      env: env(),
      maxBuffer: 8 << 20,
    }),
    run(
      "tmux",
      [
        ...sock(),
        "display-message",
        "-p",
        ...t,
        "#{pane_width}\t#{pane_current_command}",
      ],
      { env: env() },
    ),
  ]);
  const [cols, cmd = ""] = info.trim().split("\t");
  return {
    text: text
      .split("\n")
      .map((l) => l.trimEnd())
      .join("\n")
      .replace(/\n+$/, ""),
    cols: Number(cols) || 80,
    app: /codex/i.test(cmd) ? "codex" : /claude/i.test(cmd) ? "claude" : cmd,
  };
}

const MAX_LIVE = 6;
let live = 0;
const STATUS = { 403: "Forbidden", 404: "Not Found", 429: "Too Many Requests" };
function reject(socket, status) {
  socket.end(
    `HTTP/1.1 ${status} ${STATUS[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}

// http 서버에 /api/term/ws WebSocket을 붙인다.
export function attachTerminal(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  server.on("upgrade", async (req, socket, head) => {
    socket.on("error", () => {});
    const url = new URL(req.url, "http://solos");
    if (url.pathname !== "/api/term/ws") return reject(socket, 404);
    const why = ownerError(req) || originError(req, true);
    if (why) {
      console.error("term: 거절", why, req.headers.origin || "");
      return reject(socket, 403);
    }
    if (live >= MAX_LIVE) return reject(socket, 429);
    const name = url.searchParams.get("session") || "";
    const sessions = await listSessions().catch(() => []);
    if (!sessions.some((s) => s.name === name)) return reject(socket, 404);
    const cols = clamp(url.searchParams.get("cols"), 20, 400, 80),
      rows = clamp(url.searchParams.get("rows"), 5, 200, 24);
    wss.handleUpgrade(req, socket, head, (ws) =>
      open(ws, name, cols, rows, req.headers["tailscale-user-login"]),
    );
  });
  // 30초마다 살아 있는지 본다. 답이 없으면(폰이 잠들었으면) 끊어서 tmux 클라이언트를 정리한다.
  const timer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 30000);
  timer.unref();
  server.on("close", () => clearInterval(timer));
  return wss;
}

function open(ws, name, cols, rows, who = "local") {
  live++;
  console.log(`term: ${who} → ${name}`);
  const p = pty.spawn(
    "tmux",
    [...sock(), "-u", "attach-session", "-t", "=" + name],
    { name: "xterm-256color", cols, rows, cwd: homedir(), env: env() },
  );
  ws.alive = true;
  ws.on("pong", () => (ws.alive = true));
  p.onData((d) => ws.readyState === ws.OPEN && ws.send(d));
  p.onExit(() => ws.close(1000, "exit"));
  ws.on("message", (raw) => {
    let m;
    try {
      m = JSON.parse(String(raw));
    } catch {
      return;
    }
    try {
      if (m?.t === "in" && typeof m.d === "string") p.write(m.d);
      else if (m?.t === "resize")
        p.resize(clamp(m.cols, 20, 400, cols), clamp(m.rows, 5, 200, rows));
    } catch {} // tmux가 이미 끝났으면 무시한다.
  });
  ws.on("close", () => {
    live--;
    try {
      p.kill(); // tmux 클라이언트만 끈다. 세션은 그대로 남는다.
    } catch {}
    console.log(`term: ${who} ← ${name}`);
  });
}
