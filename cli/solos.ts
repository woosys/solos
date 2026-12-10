// solos CLI. 로컬 solos 서버 API를 부른다. DB를 직접 건드리지 않는다.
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
  KINDS,
  md,
  sortKey,
  todaySections,
  when,
} from "../src/lib.ts";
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
function resolveServerUrl() {
  if (process.env.SOLOS_URL) return process.env.SOLOS_URL.replace(/\/$/, "");
  if (process.env.PORT) return `http://127.0.0.1:${process.env.PORT}`;
  const file = envFile();
  if (existsSync(file)) {
    const p = parseEnv(readFileSync(file, "utf8")).PORT;
    if (p) return `http://127.0.0.1:${p}`;
  }
  return `http://127.0.0.1:${DEFAULT_PORT}`;
}
const SERVER_URL = resolveServerUrl();
const BASE = SERVER_URL + "/api";
const HELP = `solos — 1인 셀프호스트 개인 AI OS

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
  solos init-agent [--en]                      CLAUDE.md / AGENTS.md 연동 스니펫 출력

옵션
  -c, --category 커리어|연구|학교|공부|프로젝트|돈|건강|생활|none
  -p, --project 이름        --due 날짜          --high | --low | --normal
  --event --date 날짜[~날짜]  (종일)   --event --at "날짜 14:00" [--until 15:00]
  --watch [--check 날짜]    --someday    --task    --doing
  --note 메모    --link URL·경로 (여러 번)    --json

날짜: 2026-11-12, 11-12, 오늘, 내일, 모레, +3. none이면 지운다.
id: 목록 앞 6자리(더 길게 써도 됨).`;

class Fail extends Error {}
// tmux 안에서 부르면 그 세션 이름. 알림을 누르면 solos 터미널에서 그 세션이 열린다.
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
      // Uint8Array(파일)는 그대로, 나머지는 JSON으로 보낸다.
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
      "solos 서버에 연결하지 못했어요. 서버가 실행 중인지 확인해 주세요.",
    );
  }
  const data = await r.json();
  if (!r.ok) throw new Fail(data.error || "요청을 완료하지 못했어요.");
  return data;
}

// ahead: 연도 없는 날짜가 한 달 넘게 지났으면 내년으로 본다. 조회(--from/--to)에서는 끈다.
function day(s: string, ahead = true): string | null {
  const t = s.trim();
  if (t === "none") return null;
  if (/^(오늘|today)$/.test(t)) return today;
  if (/^(내일|tomorrow)$/.test(t)) return addDays(today, 1);
  if (t === "모레") return addDays(today, 2);
  let m = t.match(/^\+(\d+)d?$/);
  if (m) return addDays(today, Number(m[1]));
  const pad = (x: string | number) => String(x).padStart(2, "0");
  const real = (k: string) => {
    if (addDays(k, 0) !== k) throw new Fail(`날짜를 모르겠어요: ${s}`);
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
  throw new Fail(`날짜를 모르겠어요: ${s}`);
}
// "내일 14:00", "11-04 14:00", "2026-11-04 14:00", "14:00"(기준 날짜 사용)
function moment(s: string, base = today): string {
  const m = s.trim().match(/^(?:(.+?)\s+)?(\d{1,2}):(\d{2})$/);
  if (!m) throw new Fail(`시간을 모르겠어요: ${s} (예: "내일 14:00")`);
  const d = m[1] ? day(m[1]) : base;
  if (!d) throw new Fail(`시간을 모르겠어요: ${s}`);
  return new Date(`${d}T${m[2].padStart(2, "0")}:${m[3]}:00`).toISOString();
}

function findArea(areas: Area[], s: string): string | null {
  if (/^(none|없음|분류안됨)$/.test(s)) return null;
  const a =
    areas.find((a) => a.id === s || a.name === s) ||
    areas.find((a) => a.name.split("/").includes(s)) ||
    areas.find((a) => a.name.startsWith(s) || a.id.startsWith(s));
  if (!a)
    throw new Fail(
      `카테고리를 모르겠어요: ${s} (${areas.map((a) => a.name).join(", ")})`,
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
      ? `프로젝트가 여러 개 맞아요: ${hits.map((p) => p.name).join(", ")}`
      : `프로젝트가 없어요: ${s}. 웹의 카테고리 화면에서 만들어 주세요.`,
  );
}
function findItem(w: Workspace, id: string): Item {
  const all = [...w.tasks, ...w.trash];
  const hits = all.filter((t) => t.id.startsWith(id));
  if (id.length < 4 || !hits.length)
    throw new Fail(`항목을 찾지 못했어요: ${id}`);
  if (hits.length > 1) throw new Fail(`id가 여러 개 맞아요. 더 길게: ${id}`);
  return hits[0];
}

const yearOf = (k: string) =>
  k.slice(0, 4) === today.slice(0, 4) ? "" : `${k.slice(0, 4)}년 `;
const stamp = (iso: string) => {
  const k = dateKey(new Date(iso));
  return `${yearOf(k)}${md(k)} ${hm(iso)}`;
};
const range = (from: string, to: string) =>
  yearOf(from) + md(from) + (to === from ? "" : ` ~ ${yearOf(to)}${md(to)}`);

function line(w: Workspace, t: Item, showArea = true) {
  const box =
    t.kind === "task" || t.kind === "someday"
      ? t.status === "done"
        ? "[x]"
        : t.status === "doing"
          ? "[~]"
          : "[ ]"
      : KINDS.find((k) => k.id === t.kind)!.name;
  const a = w.areas.find((a) => a.id === t.area_id),
    p = w.projects.find((p) => p.id === t.project_id),
    wh = when(t, today);
  const meta = [
    showArea ? a?.name || "분류 안 됨" : null,
    p?.name,
    t.links.length ? `링크 ${t.links.length}` : null,
    t.deleted_at ? "휴지통" : null,
  ].filter(Boolean);
  // 올해가 아닌 날짜(지난해 일정 등)는 연도를 붙인다.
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
  `  ${p.name} ${dim("· " + (w.areas.find((a) => a.id === p.area_id)?.name || "분류 안 됨") + " · " + p.status)}`;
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
      // setup / init-agent 전용 옵션
      port: { type: "string" },
      "data-dir": { type: "string" },
      "config-dir": { type: "string" },
      owner: { type: "string" },
      "public-url": { type: "string" },
      "tailscale-port": { type: "string" },
      service: { type: "boolean" },
      "non-interactive": { type: "boolean" },
      en: { type: "boolean" },
    },
  });

// 옵션 → API 본문. edit일 때는 준 것만 바꾼다.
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
    if (!old?.start_at) throw new Fail("--until은 --at과 같이 써 주세요.");
    b.end_at = moment(o.until, dateKey(new Date(old.start_at)));
  }
  if ((kind || old?.kind) === "event" && b.due_date !== undefined)
    throw new Fail("일정은 --due 대신 --date나 --at을 써 주세요.");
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
      console.log(bold("solos 초기 설정 마법사"));
      console.log(
        dim(
          `환경: ${env.platform}${env.isWSL ? " (WSL)" : ""} · Node v${env.nodeVersion} · tmux ${env.tmuxPath ? "있음" : "없음"} · tailscale ${ts?.login || (env.tailscalePath ? "설치됨" : "없음")}`,
        ),
      );
      portVal = await ask("로컬 서버 포트 (127.0.0.1)", portVal);
      dataVal = await ask("데이터 저장 폴더 (SQLite·파일)", dataVal);
      const useTs = await ask(
        "Tailscale로 휴대폰 원격 접속을 쓸까요? (y/N)",
        ts?.login ? "y" : "n",
      );
      if (/^y/i.test(useTs)) {
        ownerVal = await ask(
          "Tailscale 소유자 로그인 (예: you@gmail.com)",
          ownerVal || ts?.login || "",
        );
        tsPortVal = await ask("Tailscale Serve HTTPS 포트", tsPortVal);
        const suggestedUrl = ts?.dnsName
          ? `https://${ts.dnsName}:${tsPortVal}`
          : "";
        publicUrlVal = await ask(
          "공개 Tailscale HTTPS 주소 (웹 푸시 VAPID subject)",
          publicUrlVal || suggestedUrl,
        );
      }
      if (env.platform === "darwin" || env.hasSystemd) {
        const svcAns = await ask(
          `${env.platform === "darwin" ? "macOS launchd" : "Linux systemd --user"} 자동 실행 서비스 파일을 만들까요? (Y/n)`,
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
      ownerLogin: ownerVal,
      publicUrl: publicUrlVal,
      tailscalePort: Number(tsPortVal) || 8444,
      installService,
    });
  } catch (e) {
    throw new Fail((e as Error).message);
  }

  if (o.json) return console.log(JSON.stringify(result, null, 2));
  console.log(bold("설정을 저장했어요"));
  console.log(`  환경 파일  ${result.envPath}`);
  console.log(`  데이터     ${result.dataDir}`);
  console.log(`  로컬 주소  ${result.localUrl}`);
  if (result.service?.path) {
    console.log(`  서비스     ${result.service.path}`);
    console.log("\n다음 명령으로 백그라운드 서비스를 켜세요:");
    for (const c of result.service.commands) console.log(`  ${c}`);
  } else {
    console.log("\n서버 실행:");
    console.log(`  cd ${APP_DIR} && npm start`);
    if (env.isWSL && !env.hasSystemd)
      console.log(
        dim(
          "  (WSL2에서 systemd 자동 실행을 쓰려면 /etc/wsl.conf 에 [boot] systemd=true 를 추가하세요)",
        ),
      );
  }
  if (ownerVal) {
    console.log("\n휴대폰 PWA 접속 (Tailscale Serve 비공개 포트):");
    console.log(`  ${result.tailscaleCommand}`);
  }
  console.log("\nAI 에이전트 연동 스니펫 보기:");
  console.log("  solos init-agent");
}

async function handleDoctor(o: Opts) {
  const report = await runDoctor({
    serverUrl: SERVER_URL,
    configDirPath: configDir(),
    envFilePath: envFile(),
  });
  if (!report.ok) process.exitCode = 1;
  if (o.json) return console.log(JSON.stringify(report, null, 2));
  console.log(
    bold("solos 상태 진단") +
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
  if (o.help || cmd === "help") return console.log(HELP);
  if (cmd === "init-agent")
    return console.log(agentSnippet({ lang: o.en ? "en" : "ko" }).trimEnd());
  if (cmd === "setup") return handleSetup(o);
  if (cmd === "doctor") return handleDoctor(o);
  const w: Workspace = await api("/workspace");
  const out = (x: unknown) => console.log(JSON.stringify(x, null, 2));
  const arg = () => {
    if (!positionals[0]) throw new Fail("id를 적어 주세요.");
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
      if (o.trash) groups = [["휴지통", w.trash]];
      else if (o.from != null || o.to != null) {
        const from = o.from != null ? day(o.from, false) : today;
        const to = o.to != null ? day(o.to, false) : from;
        if (!from || !to || to < from)
          throw new Fail("기간을 확인해 주세요. 예: --from 11-01 --to 11-07");
        const first = (t: Item) => firstIn(t, from, to);
        const items = w.tasks
          .filter((t) => inArea(t) && first(t))
          .sort((a, b) => first(a)!.localeCompare(first(b)!) || byDate(a, b));
        groups = [[range(from, to), items]];
      } else if (o.done)
        groups = [
          [
            "완료 (최근 30개)",
            w.tasks
              .filter((t) => t.status === "done" && inArea(t))
              .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
              .slice(0, 30),
          ],
        ];
      else if (o.watch)
        groups = [
          ["신경 쓸 것", open.filter((t) => t.kind === "watch").sort(byDate)],
        ];
      else if (o.someday)
        groups = [
          ["언젠가", open.filter((t) => t.kind === "someday").sort(byDate)],
        ];
      else if (o.week) {
        const end = addDays(today, 6);
        const first = (t: Item) => firstIn(t, today, end);
        const items = w.tasks
          .filter(
            (t) => (t.kind === "event" || isOpen(t)) && inArea(t) && first(t),
          )
          .sort((a, b) => first(a)!.localeCompare(first(b)!) || byDate(a, b));
        groups = [["앞으로 7일", items]];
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
          ["할 일", by("task")],
          ["일정", ev],
          ["신경 쓸 것", by("watch")],
          ["언젠가", by("someday")],
        ];
      } else {
        const s = todaySections(w.tasks, today);
        if (o.json)
          return out(Object.fromEntries(s.map((x) => [x.id, x.items])));
        groups = s.map((x) => [`${x.icon} ${x.title}`, x.items]);
      }
      if (o.json) return out(groups.flatMap(([, items]) => items));
      if (!groups.some(([, items]) => items.length))
        return console.log("비어 있어요.");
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
        throw new Fail('찾을 말을 적어 주세요: solos find "면접"');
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
      if (!hits.length) return console.log("찾지 못했어요.");
      return print(w, `"${positionals.join(" ")}"`, hits, area === undefined);
    }
    case "show": {
      const t = arg();
      if (o.json) return out(t);
      console.log(line(w, t));
      if (t.description) console.log("\n" + t.description);
      for (const l of t.links) console.log("  🔗 " + l);
      if (t.deleted_at)
        console.log(dim(`휴지통 (${t.deleted_at.slice(0, 10)})`));
      return;
    }
    case "add": {
      const title = positionals.join(" ").trim();
      if (!title) throw new Fail('제목을 적어 주세요: solos add "제목"');
      const t = await api("/tasks", "POST", { ...body(w, o), title });
      w.tasks.push(t);
      return say("추가했어요", t);
    }
    case "edit": {
      const t = arg();
      const b = body(w, o, t);
      if (positionals.length > 1 && !o.title)
        b.title = positionals.slice(1).join(" ");
      if (!Object.keys(b).length)
        throw new Fail("바꿀 내용을 적어 주세요. solos help");
      return say("고쳤어요", await api("/tasks/" + t.id, "PATCH", b));
    }
    case "done":
    case "undo": {
      const t = arg();
      return say(
        cmd === "done" ? "완료했어요" : "다시 열었어요",
        await api("/tasks/" + t.id, "PATCH", {
          status: cmd === "done" ? "done" : "todo",
        }),
      );
    }
    case "rm": {
      const t = arg();
      if (t.deleted_at)
        throw new Fail(
          "이미 휴지통에 있어요. 영구 삭제는 웹 휴지통에서 해 주세요.",
        );
      await api("/tasks/" + t.id, "DELETE");
      return console.log(`휴지통으로 옮겼어요 (30일 뒤 영구 삭제): ${t.title}`);
    }
    case "restore":
      return say(
        "복원했어요",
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
        throw new Fail('solos project add "이름" [-c 카테고리] [--note 메모]');
      const name = rest.join(" ").trim();
      if (!name) throw new Fail('이름을 적어 주세요: solos project add "이름"');
      if (w.projects.some((p) => p.name.toLowerCase() === name.toLowerCase()))
        throw new Fail(`이미 있는 프로젝트예요: ${name}`);
      const p: Project = await api("/projects", "POST", {
        name,
        area_id: o.category != null ? findArea(w.areas, o.category) : null,
        description: o.note ?? "",
      });
      return o.json ? out(p) : console.log(`만들었어요\n${projectLine(w, p)}`);
    }
    case "notify": {
      const [title, ...rest] = positionals;
      if (!title?.trim())
        throw new Fail('알림 제목을 적어 주세요: solos notify "제목" ["본문"]');
      const r = await api("/push/notice", "POST", {
        title,
        body: rest.join(" "),
        session: o.session ?? tmuxSession(),
      });
      if (o.json) return out(r);
      if (!r.sent)
        throw new Fail(
          "알림을 보내지 못했어요. 서버 로그를 확인해 주세요.",
        );
      return console.log(
        `보냈어요 (기기 ${r.sent}${r.sent < r.devices ? "/" + r.devices : ""}대)`,
      );
    }
    case "send": {
      const [title, ...rest] = positionals;
      if (!title?.trim())
        throw new Fail(
          '제목을 적어 주세요: solos send "제목" ["본문"] [-f 파일]',
        );
      const paths = o.file || [];
      for (const f of paths) {
        let st;
        try {
          st = statSync(f);
        } catch {
          throw new Fail(`파일이 없어요: ${f}`);
        }
        if (!st.isFile()) throw new Fail(`파일이 아니에요: ${f}`);
        if (st.size > 200 * 1024 * 1024)
          throw new Fail(`파일은 200MB까지예요: ${f}`);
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
        // 반쯤 올라간 메시지는 남기지 않는다.
        await api("/messages/" + m.id, "DELETE").catch(() => {});
        throw e;
      }
      const push = await api(`/messages/${m.id}/notify`, "POST");
      if (o.json) return out({ ...m, push });
      console.log(
        `보냈어요  ${dim(m.id.slice(0, 6))}  ${m.title}${m.files.length ? dim(` · 파일 ${m.files.length}개`) : ""}`,
      );
      if (!push.sent)
        console.error(
          push.devices
            ? "알림은 보내지 못했어요. 서버 로그를 확인해 주세요."
            : "알림 받을 기기가 없어서 받은함에만 넣었어요.",
        );
      return;
    }
    case "files": {
      const all: Upload[] = await api("/uploads");
      const list = o.all ? all : all.slice(0, 20);
      if (o.json) return out(list);
      if (!list.length) return console.log("올린 파일이 없어요.");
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
      if (!list.length) return console.log("받은함이 비어 있어요.");
      for (const m of list)
        console.log(
          `  ${dim(m.id.slice(0, 6))}  ${m.read_at ? dim("읽음   ") : bold("안 읽음")}  ${m.title}${m.files.length ? dim(` · 파일 ${m.files.length}`) : ""}${dim(" · " + stamp(m.created_at))}`,
        );
      return;
    }
    case "sync": {
      const s = await api("/gcal/sync", "POST");
      if (o.json) return out(s);
      if (!s.connected)
        throw new Fail(
          "구글 캘린더가 연결돼 있지 않아요. 웹 설정 화면에서 연결해 주세요.",
        );
      if (!s.enabled)
        throw new Fail(
          "구글 캘린더 동기화가 꺼져 있어요. 웹 설정 화면에서 켜 주세요.",
        );
      if (s.pending) {
        const items: { title: string }[] = s.pending.items;
        throw new Fail(
          [
            `${s.pending.side === "pull" ? "구글 캘린더에서" : "solos에서"} ${items.length}개가 한 번에 지워져서 동기화를 멈췄어요. 웹 설정 화면에서 확인해 주세요.`,
            ...items.slice(0, 10).map((x) => "  - " + x.title),
            ...(items.length > 10 ? [`  …외 ${items.length - 10}개`] : []),
          ].join("\n"),
        );
      }
      if (!s.last) throw new Fail("아직 동기화한 적이 없어요.");
      if (s.last.error) throw new Fail(`동기화하지 못했어요: ${s.last.error}`);
      const { pull, push } = s.last;
      const skipped = Object.values(pull.skipped || {}).reduce(
        (a: number, b) => a + Number(b),
        0,
      );
      const at = stamp(s.last.at);
      console.log(
        [
          `맞췄어요 ${dim(at)}`,
          `  구글 → solos  추가 ${pull.create} · 수정 ${pull.update} · 삭제 ${pull.remove}${skipped ? dim(` · 건너뜀 ${skipped}`) : ""}`,
          `  solos → 구글  추가 ${push.insert} · 수정 ${push.patch} · 삭제 ${push.remove}`,
        ].join("\n"),
      );
      return;
    }
    default:
      throw new Fail(`모르는 명령이에요: ${cmd}. solos help`);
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
