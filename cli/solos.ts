// solos CLI. Calls the local solos HTTP API without touching SQLite directly.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  configDir,
  DEFAULT_PORT,
  envFile,
  parseEnv,
} from "../server/config.mjs";
import {
  agentSnippet,
  detectEnvironment,
  detectTailscale,
  runDoctor,
  writeSetupFiles,
} from "../server/setup.mjs";
import {
  addDays,
  byDate,
  dateKey,
  daysBetween,
  firstIn,
  hm,
  isOpen,
  isPastEvent,
  kindsFor,
  md,
  sortKey,
  todaySections,
  when,
} from "../src/lib.ts";
import type { Lang } from "../src/i18n.ts";
import type {
  Area,
  Item,
  Kind,
  Message,
  Upload,
  Project,
  Workspace,
} from "../src/types.ts";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const savedEnv = (() => {
  const file = envFile();
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
})();

function resolveServerUrl() {
  if (process.env.SOLOS_URL) return process.env.SOLOS_URL.replace(/\/$/, "");
  if (process.env.PORT) return `http://127.0.0.1:${process.env.PORT}`;
  if (savedEnv.PORT) return `http://127.0.0.1:${savedEnv.PORT}`;
  return `http://127.0.0.1:${DEFAULT_PORT}`;
}
function resolveLang(o: { en?: boolean; ko?: boolean } = {}): Lang {
  if (o.en) return "en";
  if (o.ko) return "ko";
  const explicit = process.env.SOLOS_LANG || savedEnv.SOLOS_LANG;
  if (explicit) return explicit.toLowerCase().startsWith("en") ? "en" : "ko";
  const sys =
    process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || "";
  if (sys && !/^ko/i.test(sys) && !/^(C|POSIX)(\.|$)/i.test(sys)) return "en";
  return "ko";
}

const SERVER_URL = resolveServerUrl();
const BASE = SERVER_URL + "/api";
let lang: Lang = resolveLang();
const en = () => lang === "en";
const pick = <T,>(koVal: T, enVal: T): T => (en() ? enVal : koVal);

const helpText = () =>
  pick(
    `solos — 1인 셀프호스트 개인 AI OS

  solos [ls]                      오늘 화면 (밀린 것·오늘·이번 주·마감·확인·분류 안 됨)
  solos ls --week                 앞으로 7일
  solos ls -c 커리어              카테고리의 열린 항목 (--watch, --someday로 좁히기)
  solos ls --watch | --someday | --done | --trash | --all
  solos ls --from 날짜 [--to 날짜]   그 기간 (지난 일정·완료 포함, --to 없으면 하루)
  solos find 검색어 [-c 카테고리]   제목·메모·링크 (지난 일정·완료·휴지통 포함)
  solos show <id>
  solos add "제목" [옵션]
  solos edit <id> [옵션] [--title 새 제목]
  solos done <id> · solos undo <id> · solos rm <id> · solos restore <id>
  solos areas · solos projects
  solos project add "이름" [-c 카테고리] [--note 메모]
  solos sync                      구글 캘린더 지금 맞추고 결과 보기
  solos notify "제목" ["본문"]     등록된 기기에 바로 알림 (tmux 안이면 누를 때 그 세션이 열림, --session 이름)
  solos send "제목" ["본문"] [-f 파일 …]  받은함에 넣고 알림 (파일은 200MB까지)
  solos inbox [--all]             보낸 메시지와 읽음 여부 (기본 최근 20개)
  solos files [--all]             폰에서 올린 파일 경로 (최근 20개). 에이전트가 읽을 때 쓴다

설치 · 온보딩
  solos setup [--service] [--non-interactive]  초기 설정 파일·서비스 유닛 생성 마법사
  solos doctor [--json]                        Node·tmux·Tailscale·서버 상태 자가 진단
  solos init-agent [--en | --ko]               CLAUDE.md / AGENTS.md 연동 스니펫 출력

옵션
  -c, --category 커리어|연구|학교|공부|프로젝트|돈|건강|생활|none
  -p, --project 이름        --due 날짜          --high | --low | --normal
  --event --date 날짜[~날짜]  (종일)   --event --at "날짜 14:00" [--until 15:00]
  --watch [--check 날짜]    --someday    --task    --doing
  --note 메모    --link URL·경로 (여러 번)    --json    --en | --ko

날짜: 2026-11-12, 11-12, 오늘, 내일, 모레, +3. none이면 지운다.
id: 목록 앞 6자리(더 길게 써도 됨).`,
    `solos — self-hosted personal AI OS

  solos [ls]                      Today view (overdue, today, this week, deadlines, watch, uncategorized)
  solos ls --week                 Next 7 days
  solos ls -c career              Open items in a category (narrow with --watch, --someday)
  solos ls --watch | --someday | --done | --trash | --all
  solos ls --from DATE [--to DATE]  Items in date range (includes past events & completed)
  solos find QUERY [-c CATEGORY]  Search titles, notes, and links (includes trash)
  solos show <id>
  solos add "Title" [options]
  solos edit <id> [options] [--title "New title"]
  solos done <id> · solos undo <id> · solos rm <id> · solos restore <id>
  solos areas · solos projects
  solos project add "Name" [-c CATEGORY] [--note "Note"]
  solos sync                      Run Google Calendar sync now
  solos notify "Title" ["Body"]   Send Web Push alert (inside tmux, tapping opens that session; --session NAME)
  solos send "Title" ["Body"] [-f FILE …]  Deliver message & files (up to 200MB) to Inbox + push
  solos inbox [--all]             List sent inbox messages & read status (default: latest 20)
  solos files [--all]             List files uploaded from your phone (default: latest 20)

Setup & onboarding
  solos setup [--service] [--non-interactive]  Interactive config & service setup wizard
  solos doctor [--json]                        Diagnose Node, tmux, Tailscale, config & server
  solos init-agent [--en | --ko]               Print CLAUDE.md / AGENTS.md agent snippet

Options
  -c, --category career|research|school|study|project|money|health|life|none
  -p, --project NAME        --due DATE          --high | --low | --normal
  --event --date DATE[~DATE] (all-day)  --event --at "DATE 14:00" [--until 15:00]
  --watch [--check DATE]    --someday    --task    --doing
  --note TEXT    --link URL|PATH (repeatable)    --json    --en | --ko

Dates: 2026-11-12, 11-12, today, tomorrow, +3, or none to clear.
id: first 6 hex chars from list output (or longer).`,
  );

class Fail extends Error {}
function tmuxSession(): string | undefined {
  if (!process.env.TMUX) return undefined;
  try {
    return (
      execFileSync("tmux", ["display-message", "-p", "#S"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || undefined
    );
  } catch {
    return undefined;
  }
}
const today = dateKey();
const tty = process.stdout.isTTY;
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const red = (s: string) => (tty ? `\x1b[31m${s}\x1b[0m` : s);
const bold = (s: string) => (tty ? `\x1b[1m${s}\x1b[0m` : s);

async function api(path: string, method = "GET", body?: unknown) {
  let r: Response;
  try {
    r = await fetch(BASE + path, {
      method,
      headers: body
        ? {
            "Content-Type":
              body instanceof Uint8Array
                ? "application/octet-stream"
                : "application/json",
          }
        : undefined,
      body: body
        ? body instanceof Uint8Array
          ? body
          : JSON.stringify(body)
        : undefined,
    });
  } catch {
    throw new Fail(
      pick(
        "solos 서버에 연결하지 못했어요. 서버가 실행 중인지 확인해 주세요.",
        `Could not reach the solos server at ${SERVER_URL}. Make sure the server is running.`,
      ),
    );
  }
  const data = await r.json();
  if (!r.ok)
    throw new Fail(
      data.error || pick("요청을 완료하지 못했어요.", "Request failed."),
    );
  return data;
}

function day(s: string, ahead = true): string | null {
  const t = s.trim();
  if (t === "none") return null;
  if (/^(오늘|today)$/i.test(t)) return today;
  if (/^(내일|tomorrow)$/i.test(t)) return addDays(today, 1);
  if (/^(모레|dayafter)$/i.test(t)) return addDays(today, 2);
  let m = t.match(/^\+(\d+)d?$/);
  if (m) return addDays(today, Number(m[1]));
  const pad = (x: string | number) => String(x).padStart(2, "0");
  const real = (k: string) => {
    if (addDays(k, 0) !== k)
      throw new Fail(
        pick(`날짜를 모르겠어요: ${s}`, `Invalid date: ${s}`),
      );
    return k;
  };
  m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return real(`${m[1]}-${pad(m[2])}-${pad(m[3])}`);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const y = Number(today.slice(0, 4));
    const k = real(`${y}-${pad(m[1])}-${pad(m[2])}`);
    return ahead && k < addDays(today, -31)
      ? real(`${y + 1}-${pad(m[1])}-${pad(m[2])}`)
      : k;
  }
  throw new Fail(pick(`날짜를 모르겠어요: ${s}`, `Invalid date: ${s}`));
}

function moment(s: string, base = today): string {
  const m = s.trim().match(/^(?:(.+?)\s+)?(\d{1,2}):(\d{2})$/);
  if (!m)
    throw new Fail(
      pick(
        `시간을 모르겠어요: ${s} (예: "내일 14:00")`,
        `Invalid time: ${s} (e.g. "tomorrow 14:00")`,
      ),
    );
  const d = m[1] ? day(m[1]) : base;
  if (!d)
    throw new Fail(pick(`시간을 모르겠어요: ${s}`, `Invalid time: ${s}`));
  return new Date(`${d}T${m[2].padStart(2, "0")}:${m[3]}:00`).toISOString();
}

function findArea(areas: Area[], s: string): string | null {
  if (/^(none|없음|분류안됨)$/i.test(s)) return null;
  const low = s.toLowerCase();
  const a =
    areas.find((a) => a.id.toLowerCase() === low || a.name.toLowerCase() === low) ||
    areas.find((a) => a.name.toLowerCase().split("/").includes(low)) ||
    areas.find(
      (a) =>
        a.name.toLowerCase().startsWith(low) ||
        a.id.toLowerCase().startsWith(low),
    );
  if (!a)
    throw new Fail(
      pick(
        `카테고리를 모르겠어요: ${s} (${areas.map((a) => a.name).join(", ")})`,
        `Unknown category: ${s} (${areas.map((a) => a.id).join(", ")})`,
      ),
    );
  return a.id;
}

function findProject(projects: Project[], s: string): string | null {
  if (s === "none") return null;
  const hits = projects.filter((p) =>
    p.name.toLowerCase().includes(s.toLowerCase()),
  );
  const exact = hits.find((p) => p.name.toLowerCase() === s.toLowerCase());
  if (exact) return exact.id;
  if (hits.length === 1) return hits[0].id;
  throw new Fail(
    hits.length
      ? pick(
          `프로젝트가 여러 개 맞아요: ${hits.map((p) => p.name).join(", ")}`,
          `Multiple projects match: ${hits.map((p) => p.name).join(", ")}`,
        )
      : pick(
          `프로젝트가 없어요: ${s}. 웹의 카테고리 화면에서 만들어 주세요.`,
          `Project not found: ${s}. Create it with "solos project add" or in the web UI.`,
        ),
  );
}

function findItem(w: Workspace, id: string): Item {
  const all = [...w.tasks, ...w.trash];
  const hits = all.filter((t) => t.id.startsWith(id));
  if (id.length < 4 || !hits.length)
    throw new Fail(
      pick(`항목을 찾지 못했어요: ${id}`, `Item not found: ${id}`),
    );
  if (hits.length > 1)
    throw new Fail(
      pick(
        `id가 여러 개 맞아요. 더 길게: ${id}`,
        `Ambiguous id prefix, use more characters: ${id}`,
      ),
    );
  return hits[0];
}

const yearOf = (k: string) =>
  k.slice(0, 4) === today.slice(0, 4)
    ? ""
    : en()
      ? `${k.slice(0, 4)} `
      : `${k.slice(0, 4)}년 `;
const stamp = (iso: string) => {
  const k = dateKey(new Date(iso));
  return `${yearOf(k)}${md(k, lang)} ${hm(iso)}`;
};
const range = (from: string, to: string) =>
  yearOf(from) +
  md(from, lang) +
  (to === from ? "" : ` ~ ${yearOf(to)}${md(to, lang)}`);

function line(w: Workspace, t: Item, showArea = true) {
  const box =
    t.kind === "task" || t.kind === "someday"
      ? t.status === "done"
        ? "[x]"
        : t.status === "doing"
          ? "[~]"
          : "[ ]"
      : kindsFor(lang).find((k) => k.id === t.kind)!.name;
  const a = w.areas.find((a) => a.id === t.area_id),
    p = w.projects.find((p) => p.id === t.project_id),
    wh = when(t, today, lang);
  const meta = [
    showArea ? a?.name || pick("분류 안 됨", "Uncategorized") : null,
    p?.name,
    t.links.length
      ? pick(`링크 ${t.links.length}`, `${t.links.length} link(s)`)
      : null,
    t.deleted_at ? pick("휴지통", "Trash") : null,
  ].filter(Boolean);
  const k = sortKey(t);
  const year =
    wh && !wh.tone && k !== "9999" && Math.abs(daysBetween(today, k)) > 1
      ? yearOf(k)
      : "";
  const whenText = wh
    ? wh.tone === "late"
      ? red(wh.text)
      : year + wh.text
    : "";
  return `  ${dim(t.id.slice(0, 6))}  ${box} ${t.priority === "high" ? "!" : ""}${t.title}${meta.length ? dim(" · " + meta.join(" · ")) : ""}${whenText ? " · " + whenText : ""}`;
}
const projectLine = (w: Workspace, p: Project) =>
  `  ${p.name} ${dim("· " + (w.areas.find((a) => a.id === p.area_id)?.name || pick("분류 안 됨", "Uncategorized")) + " · " + p.status)}`;
const print = (w: Workspace, title: string, items: Item[], showArea = true) => {
  if (!items.length) return;
  console.log(bold(title) + dim(` ${items.length}`));
  for (const t of items) console.log(line(w, t, showArea));
};

type Opts = ReturnType<typeof parse>["values"];
const parse = (args: string[]) =>
  parseArgs({
    args,
    allowPositionals: true,
    options: {
      category: { type: "string", short: "c" },
      project: { type: "string", short: "p" },
      due: { type: "string" },
      date: { type: "string" },
      at: { type: "string" },
      until: { type: "string" },
      check: { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      note: { type: "string" },
      title: { type: "string" },
      link: { type: "string", multiple: true },
      file: { type: "string", short: "f", multiple: true },
      session: { type: "string" },
      event: { type: "boolean" },
      watch: { type: "boolean" },
      someday: { type: "boolean" },
      task: { type: "boolean" },
      doing: { type: "boolean" },
      high: { type: "boolean" },
      low: { type: "boolean" },
      normal: { type: "boolean" },
      week: { type: "boolean" },
      done: { type: "boolean" },
      trash: { type: "boolean" },
      all: { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      port: { type: "string" },
      "data-dir": { type: "string" },
      "config-dir": { type: "string" },
      owner: { type: "string" },
      "public-url": { type: "string" },
      "tailscale-port": { type: "string" },
      service: { type: "boolean" },
      "non-interactive": { type: "boolean" },
      en: { type: "boolean" },
      ko: { type: "boolean" },
    },
  });

function body(w: Workspace, o: Opts, old?: Item) {
  const b: Record<string, unknown> = {};
  const kind: Kind | undefined = o.event
    ? "event"
    : o.watch
      ? "watch"
      : o.someday
        ? "someday"
        : o.task
          ? "task"
          : undefined;
  if (kind) b.kind = kind;
  if (o.title) b.title = o.title;
  if (o.category != null) b.area_id = findArea(w.areas, o.category);
  if (o.project != null) b.project_id = findProject(w.projects, o.project);
  if (o.due != null) b.due_date = day(o.due);
  if (o.check != null) b.next_check = day(o.check);
  if (o.note != null) b.description = o.note;
  if (o.link) b.links = [...(old?.links || []), ...o.link];
  if (o.high) b.priority = "high";
  if (o.low) b.priority = "low";
  if (o.normal) b.priority = "normal";
  if (o.doing) b.status = "doing";
  if (o.date != null) {
    const [s, e] = o.date.split("~");
    b.start_date = day(s);
    b.end_date = e ? day(e) : null;
    b.start_at = b.end_at = null;
  }
  if (o.at != null) {
    b.start_at = moment(o.at);
    b.start_date = b.end_date = null;
    b.end_at = o.until
      ? moment(o.until, dateKey(new Date(b.start_at as string)))
      : null;
  } else if (o.until != null) {
    if (!old?.start_at)
      throw new Fail(
        pick("--until은 --at과 같이 써 주세요.", "--until requires --at."),
      );
    b.end_at = moment(o.until, dateKey(new Date(old.start_at)));
  }
  if ((kind || old?.kind) === "event" && b.due_date !== undefined)
    throw new Fail(
      pick(
        "일정은 --due 대신 --date나 --at을 써 주세요.",
        "Events use --date or --at instead of --due.",
      ),
    );
  return b;
}

async function handleSetup(o: Opts) {
  const env = detectEnvironment();
  const ts = detectTailscale();
  const interactive = Boolean(
    process.stdin.isTTY && process.stdout.isTTY && !o["non-interactive"],
  );
  const defaultConfigDir = o["config-dir"] || configDir();
  const defaultDataDir =
    o["data-dir"] ||
    process.env.SOLOS_DATA_DIR ||
    join(homedir(), ".local", "share", "solos", "data");
  let langVal: Lang = lang;
  let portVal = o.port || String(DEFAULT_PORT);
  let dataVal = defaultDataDir;
  let ownerVal = o.owner || "";
  let tsPortVal = o["tailscale-port"] || "8444";
  let publicUrlVal = o["public-url"] || "";
  let installService = Boolean(o.service);

  if (interactive) {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const ask = async (label: string, fallback: string) => {
      const ans = (
        await rl.question(`${label}${fallback ? ` [${fallback}]` : ""}: `)
      ).trim();
      return ans || fallback;
    };
    try {
      console.log(bold(pick("solos 초기 설정 마법사", "solos Setup Wizard")));
      console.log(
        dim(
          pick(
            `환경: ${env.platform}${env.isWSL ? " (WSL)" : ""} · Node v${env.nodeVersion} · tmux ${env.tmuxPath ? "있음" : "없음"} · tailscale ${ts?.login || (env.tailscalePath ? "설치됨" : "없음")}`,
            `Environment: ${env.platform}${env.isWSL ? " (WSL)" : ""} · Node v${env.nodeVersion} · tmux ${env.tmuxPath ? "found" : "missing"} · tailscale ${ts?.login || (env.tailscalePath ? "installed" : "missing")}`,
          ),
        ),
      );
      const chosenLang = await ask("Language / 언어 (en/ko)", langVal);
      langVal = chosenLang.toLowerCase().startsWith("ko") ? "ko" : "en";
      lang = langVal;
      portVal = await ask(
        pick("로컬 서버 포트 (127.0.0.1)", "Local server port (127.0.0.1)"),
        portVal,
      );
      dataVal = await ask(
        pick(
          "데이터 저장 폴더 (SQLite·파일)",
          "Data directory (SQLite & files)",
        ),
        dataVal,
      );
      const useTs = await ask(
        pick(
          "Tailscale로 휴대폰 원격 접속을 쓸까요? (y/N)",
          "Enable private mobile access via Tailscale Serve? (y/N)",
        ),
        ts?.login ? "y" : "n",
      );
      if (/^y/i.test(useTs)) {
        ownerVal = await ask(
          pick(
            "Tailscale 소유자 로그인 (예: you@gmail.com)",
            "Tailscale owner login (e.g. you@gmail.com)",
          ),
          ownerVal || ts?.login || "",
        );
        tsPortVal = await ask(
          pick("Tailscale Serve HTTPS 포트", "Tailscale Serve HTTPS port"),
          tsPortVal,
        );
        const suggestedUrl = ts?.dnsName
          ? `https://${ts.dnsName}:${tsPortVal}`
          : "";
        publicUrlVal = await ask(
          pick(
            "공개 Tailscale HTTPS 주소 (웹 푸시 VAPID subject)",
            "Tailscale HTTPS URL (Web Push VAPID subject)",
          ),
          publicUrlVal || suggestedUrl,
        );
      }
      if (env.platform === "darwin" || env.hasSystemd) {
        const svcAns = await ask(
          pick(
            `${env.platform === "darwin" ? "macOS launchd" : "Linux systemd --user"} 자동 실행 서비스 파일을 만들까요? (Y/n)`,
            `Generate ${env.platform === "darwin" ? "macOS launchd" : "Linux systemd --user"} background service file? (Y/n)`,
          ),
          "y",
        );
        installService = !/^n/i.test(svcAns);
      }
    } finally {
      rl.close();
    }
  }

  let result;
  try {
    result = writeSetupFiles({
      appDir: APP_DIR,
      configDir: defaultConfigDir,
      dataDir: dataVal,
      port: Number(portVal),
      lang: langVal,
      ownerLogin: ownerVal,
      publicUrl: publicUrlVal,
      tailscalePort: Number(tsPortVal) || 8444,
      installService,
    });
  } catch (e) {
    throw new Fail((e as Error).message);
  }

  if (o.json) return console.log(JSON.stringify(result, null, 2));
  console.log(bold(pick("설정을 저장했어요", "Configuration saved")));
  console.log(`  ${pick("환경 파일", "Env file")}  ${result.envPath}`);
  console.log(`  ${pick("데이터   ", "Data dir")}  ${result.dataDir}`);
  console.log(`  ${pick("로컬 주소", "Local URL")} ${result.localUrl}`);
  if (result.service?.path) {
    console.log(`  ${pick("서비스   ", "Service  ")} ${result.service.path}`);
    console.log(
      pick(
        "\n다음 명령으로 백그라운드 서비스를 켜세요:",
        "\nStart the background service with:",
      ),
    );
    for (const c of result.service.commands) console.log(`  ${c}`);
  } else {
    console.log(pick("\n서버 실행:", "\nStart server:"));
    console.log(`  cd ${APP_DIR} && npm start`);
    if (env.isWSL && !env.hasSystemd)
      console.log(
        dim(
          pick(
            "  (WSL2에서 systemd 자동 실행을 쓰려면 /etc/wsl.conf 에 [boot] systemd=true 를 추가하세요)",
            "  (For systemd on WSL2, add [boot] systemd=true to /etc/wsl.conf)",
          ),
        ),
      );
  }
  if (ownerVal) {
    console.log(
      pick(
        "\n휴대폰 PWA 접속 (Tailscale Serve 비공개 포트):",
        "\nPrivate mobile PWA via Tailscale Serve:",
      ),
    );
    console.log(`  ${result.tailscaleCommand}`);
  }
  console.log(
    pick("\nAI 에이전트 연동 스니펫 보기:", "\nPrint AI agent snippet:"),
  );
  console.log("  solos init-agent");
}

async function handleDoctor(o: Opts) {
  const report = await runDoctor({
    serverUrl: SERVER_URL,
    configDirPath: configDir(),
    envFilePath: envFile(),
    lang,
  });
  if (!report.ok) process.exitCode = 1;
  if (o.json) return console.log(JSON.stringify(report, null, 2));
  console.log(
    bold(pick("solos 상태 진단", "solos diagnostics")) +
      dim(
        ` (${report.env.platform}${report.env.isWSL ? " · WSL" : ""}${report.env.hasSystemd ? " · systemd" : ""})`,
      ),
  );
  for (const c of report.checks) {
    const icon = c.ok ? "✓" : c.optional ? "!" : red("✗");
    console.log(`  ${icon} ${c.name.padEnd(10)} ${c.detail}`);
  }
}

async function main(argv: string[]) {
  const cmd = argv[0] && !argv[0].startsWith("-") ? argv[0] : "ls";
  const { values: o, positionals } = parse(
    argv[0] === cmd ? argv.slice(1) : argv,
  );
  lang = resolveLang(o);
  if (o.help || cmd === "help") return console.log(helpText());
  if (cmd === "init-agent")
    return console.log(agentSnippet({ lang }).trimEnd());
  if (cmd === "setup") return handleSetup(o);
  if (cmd === "doctor") return handleDoctor(o);
  const w: Workspace = await api("/workspace");
  const out = (x: unknown) => console.log(JSON.stringify(x, null, 2));
  const arg = () => {
    if (!positionals[0])
      throw new Fail(pick("id를 적어 주세요.", "Please provide an item id."));
    return findItem(w, positionals[0]);
  };
  const say = (verb: string, t: Item) =>
    o.json ? out(t) : console.log(`${verb}\n${line(w, t)}`);
  switch (cmd) {
    case "ls": {
      const area =
        o.category != null ? findArea(w.areas, o.category) : undefined;
      const inArea = (t: Item) => area === undefined || t.area_id === area;
      const open = w.tasks.filter((t) => isOpen(t) && inArea(t));
      let groups: [string, Item[]][];
      if (o.trash) groups = [[pick("휴지통", "Trash"), w.trash]];
      else if (o.from != null || o.to != null) {
        const from = o.from != null ? day(o.from, false) : today;
        const to = o.to != null ? day(o.to, false) : from;
        if (!from || !to || to < from)
          throw new Fail(
            pick(
              "기간을 확인해 주세요. 예: --from 11-01 --to 11-07",
              "Invalid date range. Example: --from 11-01 --to 11-07",
            ),
          );
        const first = (t: Item) => firstIn(t, from, to);
        const items = w.tasks
          .filter((t) => inArea(t) && first(t))
          .sort((a, b) => first(a)!.localeCompare(first(b)!) || byDate(a, b));
        groups = [[range(from, to), items]];
      } else if (o.done)
        groups = [
          [
            pick("완료 (최근 30개)", "Done (latest 30)"),
            w.tasks
              .filter((t) => t.status === "done" && inArea(t))
              .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
              .slice(0, 30),
          ],
        ];
      else if (o.watch)
        groups = [
          [
            pick("신경 쓸 것", "Watch"),
            open.filter((t) => t.kind === "watch").sort(byDate),
          ],
        ];
      else if (o.someday)
        groups = [
          [
            pick("언젠가", "Someday"),
            open.filter((t) => t.kind === "someday").sort(byDate),
          ],
        ];
      else if (o.week) {
        const end = addDays(today, 6);
        const first = (t: Item) => firstIn(t, today, end);
        const items = w.tasks
          .filter(
            (t) => (t.kind === "event" || isOpen(t)) && inArea(t) && first(t),
          )
          .sort((a, b) => first(a)!.localeCompare(first(b)!) || byDate(a, b));
        groups = [[pick("앞으로 7일", "Next 7 days"), items]];
      } else if (area !== undefined || o.all) {
        const live = (t: Item) => t.kind !== "event" || !isPastEvent(t, today);
        const by = (k: Kind) =>
          open.filter((t) => t.kind === k && live(t)).sort(byDate);
        const ev = w.tasks
          .filter(
            (t) => t.kind === "event" && inArea(t) && !isPastEvent(t, today),
          )
          .sort(byDate);
        groups = [
          [pick("할 일", "Tasks"), by("task")],
          [pick("일정", "Events"), ev],
          [pick("신경 쓸 것", "Watch"), by("watch")],
          [pick("언젠가", "Someday"), by("someday")],
        ];
      } else {
        const s = todaySections(w.tasks, today, lang);
        if (o.json)
          return out(Object.fromEntries(s.map((x) => [x.id, x.items])));
        groups = s.map((x) => [`${x.icon} ${x.title}`, x.items]);
      }
      if (o.json) return out(groups.flatMap(([, items]) => items));
      if (!groups.some(([, items]) => items.length))
        return console.log(pick("비어 있어요.", "Nothing here."));
      groups.forEach(([title, items]) =>
        print(w, title, items, area === undefined),
      );
      return;
    }
    case "find": {
      const words = positionals
        .map((s) => s.toLowerCase().trim())
        .filter(Boolean);
      if (!words.length)
        throw new Fail(
          pick(
            '찾을 말을 적어 주세요: solos find "면접"',
            'Provide a search query: solos find "meeting"',
          ),
        );
      const area =
        o.category != null ? findArea(w.areas, o.category) : undefined;
      const hits = [...w.tasks, ...w.trash]
        .filter(
          (t) =>
            (area === undefined || t.area_id === area) &&
            words.every((x) =>
              [t.title, t.description, ...t.links]
                .join("\n")
                .toLowerCase()
                .includes(x),
            ),
        )
        .sort(byDate);
      if (o.json) return out(hits);
      if (!hits.length)
        return console.log(pick("찾지 못했어요.", "No matches found."));
      return print(w, `"${positionals.join(" ")}"`, hits, area === undefined);
    }
    case "show": {
      const t = arg();
      if (o.json) return out(t);
      console.log(line(w, t));
      if (t.description) console.log("\n" + t.description);
      for (const l of t.links) console.log("  🔗 " + l);
      if (t.deleted_at)
        console.log(
          dim(`${pick("휴지통", "Trash")} (${t.deleted_at.slice(0, 10)})`),
        );
      return;
    }
    case "add": {
      const title = positionals.join(" ").trim();
      if (!title)
        throw new Fail(
          pick(
            '제목을 적어 주세요: solos add "제목"',
            'Please provide a title: solos add "Title"',
          ),
        );
      const t = await api("/tasks", "POST", { ...body(w, o), title });
      w.tasks.push(t);
      return say(pick("추가했어요", "Added"), t);
    }
    case "edit": {
      const t = arg();
      const b = body(w, o, t);
      if (positionals.length > 1 && !o.title)
        b.title = positionals.slice(1).join(" ");
      if (!Object.keys(b).length)
        throw new Fail(
          pick(
            "바꿀 내용을 적어 주세요. solos help",
            "Specify fields to edit. See: solos help",
          ),
        );
      return say(
        pick("고쳤어요", "Updated"),
        await api("/tasks/" + t.id, "PATCH", b),
      );
    }
    case "done":
    case "undo": {
      const t = arg();
      return say(
        cmd === "done"
          ? pick("완료했어요", "Completed")
          : pick("다시 열었어요", "Reopened"),
        await api("/tasks/" + t.id, "PATCH", {
          status: cmd === "done" ? "done" : "todo",
        }),
      );
    }
    case "rm": {
      const t = arg();
      if (t.deleted_at)
        throw new Fail(
          pick(
            "이미 휴지통에 있어요. 영구 삭제는 웹 휴지통에서 해 주세요.",
            "Already in trash. Permanently delete it in the web Trash view.",
          ),
        );
      await api("/tasks/" + t.id, "DELETE");
      return console.log(
        pick(
          `휴지통으로 옮겼어요 (30일 뒤 영구 삭제): ${t.title}`,
          `Moved to trash (purges in 30 days): ${t.title}`,
        ),
      );
    }
    case "restore":
      return say(
        pick("복원했어요", "Restored"),
        await api("/tasks/" + arg().id + "/restore", "POST"),
      );
    case "areas":
      if (o.json) return out(w.areas);
      for (const a of w.areas)
        console.log(
          `  ${a.id.padEnd(9)} ${a.name} ${dim(String(w.tasks.filter((t) => t.area_id === a.id && isOpen(t)).length))}`,
        );
      return;
    case "projects":
      if (o.json) return out(w.projects);
      for (const p of w.projects) console.log(projectLine(w, p));
      return;
    case "project": {
      const [sub, ...rest] = positionals;
      if (sub !== "add")
        throw new Fail(
          pick(
            'solos project add "이름" [-c 카테고리] [--note 메모]',
            'solos project add "Name" [-c CATEGORY] [--note "Note"]',
          ),
        );
      const name = rest.join(" ").trim();
      if (!name)
        throw new Fail(
          pick(
            '이름을 적어 주세요: solos project add "이름"',
            'Please provide a name: solos project add "Name"',
          ),
        );
      if (w.projects.some((p) => p.name.toLowerCase() === name.toLowerCase()))
        throw new Fail(
          pick(
            `이미 있는 프로젝트예요: ${name}`,
            `Project already exists: ${name}`,
          ),
        );
      const p: Project = await api("/projects", "POST", {
        name,
        area_id: o.category != null ? findArea(w.areas, o.category) : null,
        description: o.note ?? "",
      });
      return o.json
        ? out(p)
        : console.log(`${pick("만들었어요", "Created")}\n${projectLine(w, p)}`);
    }
    case "notify": {
      const [title, ...rest] = positionals;
      if (!title?.trim())
        throw new Fail(
          pick(
            '알림 제목을 적어 주세요: solos notify "제목" ["본문"]',
            'Please provide a title: solos notify "Title" ["Body"]',
          ),
        );
      const r = await api("/push/notice", "POST", {
        title,
        body: rest.join(" "),
        session: o.session ?? tmuxSession(),
      });
      if (o.json) return out(r);
      if (!r.sent)
        throw new Fail(
          pick(
            "알림을 보내지 못했어요. 서버 로그를 확인해 주세요.",
            "Failed to send notification. Check the server logs.",
          ),
        );
      return console.log(
        pick(
          `보냈어요 (기기 ${r.sent}${r.sent < r.devices ? "/" + r.devices : ""}대)`,
          `Sent (${r.sent}${r.sent < r.devices ? "/" + r.devices : ""} device(s))`,
        ),
      );
    }
    case "send": {
      const [title, ...rest] = positionals;
      if (!title?.trim())
        throw new Fail(
          pick(
            '제목을 적어 주세요: solos send "제목" ["본문"] [-f 파일]',
            'Please provide a title: solos send "Title" ["Body"] [-f FILE]',
          ),
        );
      const paths = o.file || [];
      for (const f of paths) {
        let st;
        try {
          st = statSync(f);
        } catch {
          throw new Fail(pick(`파일이 없어요: ${f}`, `File not found: ${f}`));
        }
        if (!st.isFile())
          throw new Fail(
            pick(`파일이 아니에요: ${f}`, `Not a regular file: ${f}`),
          );
        if (st.size > 200 * 1024 * 1024)
          throw new Fail(
            pick(
              `파일은 200MB까지예요: ${f}`,
              `File exceeds 200MB limit: ${f}`,
            ),
          );
      }
      const m = await api("/messages", "POST", {
        title,
        body: rest.join(" "),
      });
      try {
        for (const f of paths)
          m.files.push(
            await api(
              `/messages/${m.id}/files?name=${encodeURIComponent(basename(f))}`,
              "PUT",
              await readFile(f),
            ),
          );
      } catch (e) {
        await api("/messages/" + m.id, "DELETE").catch(() => {});
        throw e;
      }
      const push = await api(`/messages/${m.id}/notify`, "POST");
      if (o.json) return out({ ...m, push });
      console.log(
        pick(
          `보냈어요  ${dim(m.id.slice(0, 6))}  ${m.title}${m.files.length ? dim(` · 파일 ${m.files.length}개`) : ""}`,
          `Sent  ${dim(m.id.slice(0, 6))}  ${m.title}${m.files.length ? dim(` · ${m.files.length} file(s)`) : ""}`,
        ),
      );
      if (!push.sent)
        console.error(
          push.devices
            ? pick(
                "알림은 보내지 못했어요. 서버 로그를 확인해 주세요.",
                "Message saved, but push notification failed. Check server logs.",
              )
            : pick(
                "알림 받을 기기가 없어서 받은함에만 넣었어요.",
                "Saved to inbox (no push-subscribed devices).",
              ),
        );
      return;
    }
    case "files": {
      const all: Upload[] = await api("/uploads");
      const list = o.all ? all : all.slice(0, 20);
      if (o.json) return out(list);
      if (!list.length)
        return console.log(
          pick("올린 파일이 없어요.", "No uploaded files yet."),
        );
      const mb = (n: number) =>
        n < 1048576
          ? `${Math.max(1, Math.round(n / 1024))}KB`
          : `${(n / 1048576).toFixed(1)}MB`;
      for (const f of list)
        console.log(
          `  ${f.path}${dim(` · ${mb(f.size)} · ${stamp(f.created_at)}`)}`,
        );
      return;
    }
    case "inbox": {
      const all: Message[] = await api("/messages");
      const list = o.all ? all : all.slice(0, 20);
      if (o.json) return out(list);
      if (!list.length)
        return console.log(pick("받은함이 비어 있어요.", "Inbox is empty."));
      for (const m of list)
        console.log(
          `  ${dim(m.id.slice(0, 6))}  ${m.read_at ? dim(pick("읽음   ", "read  ")) : bold(pick("안 읽음", "unread"))}  ${m.title}${m.files.length ? dim(pick(` · 파일 ${m.files.length}`, ` · ${m.files.length} file(s)`)) : ""}${dim(" · " + stamp(m.created_at))}`,
        );
      return;
    }
    case "sync": {
      const s = await api("/gcal/sync", "POST");
      if (o.json) return out(s);
      if (!s.connected)
        throw new Fail(
          pick(
            "구글 캘린더가 연결돼 있지 않아요. 웹 설정 화면에서 연결해 주세요.",
            "Google Calendar is not connected. Connect it in web Settings.",
          ),
        );
      if (!s.enabled)
        throw new Fail(
          pick(
            "구글 캘린더 동기화가 꺼져 있어요. 웹 설정 화면에서 켜 주세요.",
            "Google Calendar sync is disabled. Enable it in web Settings.",
          ),
        );
      if (s.pending) {
        const items: { title: string }[] = s.pending.items;
        throw new Fail(
          [
            pick(
              `${s.pending.side === "pull" ? "구글 캘린더에서" : "solos에서"} ${items.length}개가 한 번에 지워져서 동기화를 멈췄어요. 웹 설정 화면에서 확인해 주세요.`,
              `Sync paused: ${items.length} items deleted at once in ${s.pending.side === "pull" ? "Google Calendar" : "solos"}. Review in web Settings.`,
            ),
            ...items.slice(0, 10).map((x) => "  - " + x.title),
            ...(items.length > 10
              ? [
                  pick(
                    `  …외 ${items.length - 10}개`,
                    `  …and ${items.length - 10} more`,
                  ),
                ]
              : []),
          ].join("\n"),
        );
      }
      if (!s.last)
        throw new Fail(
          pick("아직 동기화한 적이 없어요.", "No sync has run yet."),
        );
      if (s.last.error)
        throw new Fail(
          pick(
            `동기화하지 못했어요: ${s.last.error}`,
            `Sync failed: ${s.last.error}`,
          ),
        );
      const { pull, push } = s.last;
      const skipped = Object.values(pull.skipped || {}).reduce(
        (a: number, b) => a + Number(b),
        0,
      );
      const at = stamp(s.last.at);
      console.log(
        [
          `${pick("맞췄어요", "Synced")} ${dim(at)}`,
          pick(
            `  구글 → solos  추가 ${pull.create} · 수정 ${pull.update} · 삭제 ${pull.remove}${skipped ? dim(` · 건너뜀 ${skipped}`) : ""}`,
            `  Google → solos  +${pull.create} · ~${pull.update} · -${pull.remove}${skipped ? dim(` · skipped ${skipped}`) : ""}`,
          ),
          pick(
            `  solos → 구글  추가 ${push.insert} · 수정 ${push.patch} · 삭제 ${push.remove}`,
            `  solos → Google  +${push.insert} · ~${push.patch} · -${push.remove}`,
          ),
        ].join("\n"),
      );
      return;
    }
    default:
      throw new Fail(
        pick(
          `모르는 명령이에요: ${cmd}. solos help`,
          `Unknown command: ${cmd}. Run: solos help`,
        ),
      );
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error(
    e instanceof Fail || e?.code?.startsWith?.("ERR_PARSE_ARGS")
      ? e.message
      : e,
  );
  process.exit(1);
});
