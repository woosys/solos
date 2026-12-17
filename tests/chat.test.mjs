import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 실제 tmux 세션·기록은 건드리지 않는다: 임시 소켓 + 가짜 기록 폴더 + 가짜 에이전트(sh 스크립트).
const temp = mkdtempSync(join(tmpdir(), "solos-chat-"));
const sockDir = mkdtempSync("/tmp/solos-ct-"); // 유닉스 소켓 경로 108자 제한
const sock = join(sockDir, "s");
const home = join(temp, "home"),
  bin = join(temp, "bin"),
  out = join(temp, "out");
for (const d of [home, bin, out]) mkdirSync(d, { recursive: true });
process.env.SOLOS_DATA_DIR = join(temp, "data");
process.env.SOLOS_TMUX_SOCKET = sock;
process.env.SOLOS_CHAT_HOME = home;
process.env.SOLOS_OWNER_LOGIN = "owner@test";
const { app } = await import("../server/index.mjs");
const { db } = await import("../server/db.mjs");
const {
  backLines,
  cleanText,
  hasCue,
  noReply,
  plainLines,
  previewOf,
  sessionState,
  shortPath,
  summaryStats,
} = await import("../server/chat.mjs");
const { resetSystemCache } = await import("../server/sysinfo.mjs");
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

// 머리글을 마음대로 넣으려고 http.request를 쓴다(fetch는 Host·Origin을 못 바꿀 수 있다).
function call(path, { method = "GET", body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = request(
      base + "/api" + path,
      {
        method,
        headers: {
          ...(data
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(data),
              }
            : {}),
          ...headers,
        },
      },
      (res) => {
        let s = "";
        res.on("data", (d) => (s += d));
        res.on("end", () =>
          resolve({ status: res.statusCode, data: s ? JSON.parse(s) : null }),
        );
      },
    );
    r.on("error", reject);
    if (data) r.write(data);
    r.end();
  });
}
const send = (session, text, headers = { Origin: base }) =>
  call(`/chat/${encodeURIComponent(session)}/send`, {
    method: "POST",
    body: { text },
    headers,
  });
const messages = (session, q = "") =>
  call(`/chat/${encodeURIComponent(session)}/messages${q}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("시간 초과");
    await sleep(150);
  }
}
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

// ── 가짜 기록 ──
const CID = "0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0";
const agyDir = join(
  home,
  ".gemini/antigravity-cli/brain",
  CID,
  ".system_generated/logs",
);
const lock = join(home, ".gemini/antigravity-cli/presence", CID + ".lock");
const longAsk = "긴 질문 " + "가".repeat(300) + " 끝";
const longAnswer = "긴 답 " + "나".repeat(300) + " 끝";
const agyFull = [
  {
    step_index: 1,
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    status: "DONE",
    created_at: "2026-12-16T01:00:00Z",
    content:
      "<USER_REQUEST>\n첫 질문이야\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: x\n</ADDITIONAL_METADATA>",
  },
  {
    step_index: 2,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    created_at: "2026-12-16T01:00:05Z",
    content: "확인해 볼게.",
    thinking: "속으로 하는 생각",
    tool_calls: [{ name: "run_command", args: {} }],
  },
  {
    step_index: 3,
    source: "MODEL",
    type: "GENERIC",
    status: "DONE",
    created_at: "2026-12-16T01:00:06Z",
    content: "도구 원시 출력",
  },
  {
    step_index: 4,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    created_at: "2026-12-16T01:00:09Z",
    content: "**답**: 됐어.",
    thinking: "생각",
  },
  {
    step_index: 5,
    source: "SYSTEM",
    type: "SYSTEM_MESSAGE",
    status: "DONE",
    created_at: "2026-12-16T01:00:10Z",
    content:
      "The following is a <SYSTEM_MESSAGE> not actually sent by the user.",
  },
  {
    step_index: 6,
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    status: "DONE",
    created_at: "2026-12-16T01:01:00Z",
    content: `<USER_REQUEST>\n${longAsk}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nmeta\n</ADDITIONAL_METADATA>`,
  },
  {
    step_index: 7,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    created_at: "2026-12-16T01:01:05Z",
    content: longAnswer,
  },
  {
    step_index: 8,
    source: "SYSTEM",
    type: "CHECKPOINT",
    status: "DONE",
    created_at: "2026-12-16T01:02:00Z",
    content: "# Resuming from a compaction\n요약",
  },
];
// transcript.jsonl은 긴 필드를 잘라 두고 truncated_fields로 알린다.
const agyShort = agyFull.map((r) =>
  r.step_index === 6 || r.step_index === 7
    ? { ...r, content: r.content.slice(0, 40), truncated_fields: ["content"] }
    : r,
);
mkdirSync(agyDir, { recursive: true });
mkdirSync(join(home, ".gemini/antigravity-cli/presence"), { recursive: true });
writeFileSync(lock, "");
writeFileSync(join(agyDir, "transcript.jsonl"), jsonl(agyShort));
writeFileSync(join(agyDir, "transcript_full.jsonl"), jsonl(agyFull));

const SID = "11111111-2222-4333-8444-555555555555";
const cwd = "/home/test/my_proj.x";
const claudeFile = join(
  home,
  ".claude/projects/-home-test-my-proj-x",
  SID + ".jsonl",
);
const t = (s) => `2026-12-16T02:00:${String(s).padStart(2, "0")}Z`;
mkdirSync(join(home, ".claude/projects/-home-test-my-proj-x"), {
  recursive: true,
});
mkdirSync(join(home, ".claude/sessions"), { recursive: true });
writeFileSync(
  claudeFile,
  jsonl([
    { type: "permission-mode", permissionMode: "bypassPermissions" },
    {
      type: "user",
      timestamp: t(1),
      message: { role: "user", content: "클로드 첫 질문" },
    },
    {
      type: "assistant",
      timestamp: t(2),
      message: {
        role: "assistant",
        content: [{ type: "thinking", thinking: "비밀 생각" }],
      },
    },
    {
      type: "assistant",
      timestamp: t(3),
      message: {
        role: "assistant",
        content: [{ type: "text", text: "파일을 볼게요." }],
      },
    },
    {
      type: "assistant",
      timestamp: t(4),
      message: {
        role: "assistant",
        content: [{ type: "tool_use", id: "tu1", name: "Read", input: {} }],
      },
    },
    {
      type: "user",
      timestamp: t(5),
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "tu1", content: "파일 원문" },
        ],
      },
    },
    {
      type: "attachment",
      timestamp: t(6),
      attachment: {
        type: "queued_command",
        prompt: "작업 중에 친 말",
        commandMode: "prompt",
        origin: { kind: "human" },
      },
    },
    {
      type: "attachment",
      timestamp: t(6),
      attachment: {
        type: "queued_command",
        prompt: "<task-notification>\n끝남\n</task-notification>",
        commandMode: "task-notification",
      },
    },
    {
      type: "assistant",
      timestamp: t(7),
      isSidechain: true,
      message: {
        role: "assistant",
        content: [{ type: "text", text: "하위 에이전트 글" }],
      },
    },
    {
      type: "assistant",
      timestamp: t(8),
      message: {
        role: "assistant",
        content: [{ type: "text", text: "## 결과\n- 하나\n- 둘" }],
      },
    },
    {
      type: "user",
      timestamp: t(9),
      isMeta: true,
      message: {
        role: "user",
        content: "Another Claude session sent a message: hi",
      },
    },
    {
      type: "user",
      timestamp: t(10),
      message: {
        role: "user",
        content:
          "<task-notification>\n<task-id>x</task-id>\n</task-notification>",
      },
    },
    {
      type: "user",
      timestamp: t(11),
      isCompactSummary: true,
      message: {
        role: "user",
        content: "This session is being continued from a previous conversation",
      },
    },
    {
      type: "user",
      timestamp: t(12),
      message: {
        role: "user",
        content: [
          { type: "text", text: "Base directory for this skill: /x\n# skill" },
        ],
      },
    },
    {
      type: "user",
      timestamp: t(13),
      message: {
        role: "user",
        content: [
          {
            type: "text",
            text: "두 번째 질문<system-reminder>숨은 알림</system-reminder>",
          },
        ],
      },
    },
    {
      type: "assistant",
      timestamp: t(14),
      message: {
        role: "assistant",
        content: [{ type: "text", text: "두 번째 답" }],
      },
    },
  ]),
);

const rollout = join(
  home,
  ".codex/sessions/2026/12/16/rollout-2026-12-16T11-00-00-aaaa.jsonl",
);
const ts = (s) => `2026-12-16T03:00:${String(s).padStart(2, "0")}.000Z`;
const ri = (s, payload) => ({
  timestamp: ts(s),
  type: "response_item",
  payload,
});
mkdirSync(join(home, ".codex/sessions/2026/12/16"), { recursive: true });
writeFileSync(
  rollout,
  jsonl([
    {
      timestamp: ts(0),
      type: "session_meta",
      payload: { id: "aaaa", cwd: "/x" },
    },
    ri(1, {
      type: "message",
      role: "developer",
      content: [{ type: "input_text", text: "<permissions instructions>" }],
    }),
    ri(1, {
      type: "message",
      role: "user",
      content: [
        {
          type: "input_text",
          text: "# AGENTS.md instructions for /x\n<INSTRUCTIONS>규칙</INSTRUCTIONS>",
        },
      ],
    }),
    ri(1, {
      type: "message",
      role: "user",
      content: [
        {
          type: "input_text",
          text: "<environment_context>\n<cwd>/x</cwd>\n</environment_context>",
        },
      ],
    }),
    ri(2, {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: "코덱스야 이거 해줘" }],
    }),
    ri(3, { type: "reasoning", summary: [], encrypted_content: "zzz" }),
    ri(4, {
      type: "message",
      role: "assistant",
      phase: "commentary",
      content: [{ type: "output_text", text: "로그를 볼게요." }],
    }),
    ri(5, {
      type: "function_call",
      name: "exec",
      arguments: "{}",
      call_id: "c1",
    }),
    ri(6, { type: "function_call_output", call_id: "c1", output: "큰 출력" }),
    ri(7, {
      type: "function_call",
      name: "send_message_to_user_async",
      arguments: JSON.stringify({ message: "중간 보고: 절반 끝" }),
      call_id: "c2",
    }),
    ri(8, {
      type: "custom_tool_call",
      name: "exec",
      input: "ls",
      call_id: "c3",
    }),
    ri(9, {
      type: "message",
      role: "assistant",
      phase: "final_answer",
      content: [{ type: "output_text", text: "다 했어요. `ok`" }],
    }),
    {
      timestamp: ts(10),
      type: "event_msg",
      payload: { type: "task_complete", last_agent_message: "다 했어요." },
    },
  ]),
);

// ── 가짜 에이전트: 이름이 곧 프로세스 이름(comm)이다. 받은 줄을 파일에 적는다. ──
const loop = (name) =>
  `while IFS= read -r line; do printf '%s\\n' "$line" >> '${join(out, name)}'; done\n`;
const script = (name, body) => {
  const dir = join(bin, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), "#!/bin/sh\n" + body + loop(name));
  chmodSync(join(dir, name), 0o755);
  return join(dir, name);
};
const agyBin = script("agy", `exec 3<'${lock}'\n`);
const claudeBin = script(
  "claude",
  `printf '{"pid":%s,"sessionId":"${SID}","cwd":"${cwd}","status":"idle"}' $$ > '${join(home, ".claude/sessions")}'/$$.json\n`,
);
const codexBin = script(
  "codex",
  `exec 3<'${rollout}'\nprintf 'Working (3s - esc to interrupt)\\n'\n`,
);
const tmux = (...a) =>
  execFileSync("tmux", ["-f", "/dev/null", "-S", sock, ...a], {
    encoding: "utf8",
  });

before(async () => {
  tmux("new-session", "-d", "-s", "agy1", "-x", "120", "-y", "30", agyBin);
  tmux("new-session", "-d", "-s", "클로드", "-x", "120", "-y", "30", claudeBin);
  tmux("new-session", "-d", "-s", "codex1", "-x", "120", "-y", "30", codexBin);
  tmux("new-session", "-d", "-s", "sh1", "-x", "120", "-y", "30", "sh");
  await until(async () => {
    const l = (await call("/term/sessions")).data;
    return l.length === 4 && l.filter((s) => s.chatReady).length === 3;
  });
});

test("세션 목록에 app·chatReady·busy가 붙는다(기존 필드는 그대로)", async () => {
  const { status, data } = await call("/term/sessions");
  assert.equal(status, 200);
  const by = Object.fromEntries(data.map((s) => [s.name, s]));
  assert.deepEqual(
    Object.fromEntries(data.map((s) => [s.name, [s.app, s.chatReady, s.busy]])),
    {
      agy1: ["agy", true, false],
      클로드: ["claude", true, false],
      codex1: ["codex", true, true], // 화면에 esc to interrupt
      sh1: ["shell", false, false],
    },
  );
  for (const k of ["windows", "attached", "activity"])
    assert.ok(k in by.agy1, k);
});

test("agy: <USER_REQUEST>만 남기고 시스템·도구 출력은 빼며, 잘린 줄은 transcript_full에서 채운다", async () => {
  const { status, data } = await messages("agy1");
  assert.equal(status, 200);
  assert.equal(data.app, "agy");
  assert.equal(data.chatReady, true);
  assert.equal(data.hasMore, false);
  assert.deepEqual(
    data.messages.map((m) => [m.role, m.text, m.notes, m.toolCount]),
    [
      ["user", "첫 질문이야", undefined, undefined],
      ["assistant", "**답**: 됐어.", ["확인해 볼게."], 1],
      ["user", longAsk, undefined, undefined],
      ["assistant", longAnswer, undefined, undefined],
    ],
  );
  assert.equal(data.messages[0].at, "2026-12-16T01:00:00Z");
  assert.ok(!JSON.stringify(data).includes("생각"));
  assert.ok(!JSON.stringify(data).includes("도구 원시 출력"));
});

test("claude: 실제 입력·작업 중 입력·보이는 답만. 도구 결과·메타·알림·스킬·compact·하위 에이전트는 뺀다", async () => {
  const { data } = await messages("클로드");
  assert.equal(data.app, "claude");
  assert.deepEqual(
    data.messages.map((m) => [m.role, m.text, m.notes, m.toolCount]),
    [
      ["user", "클로드 첫 질문", undefined, undefined],
      ["assistant", "파일을 볼게요.", undefined, 1],
      ["user", "작업 중에 친 말", undefined, undefined],
      ["assistant", "## 결과\n- 하나\n- 둘", undefined, undefined],
      ["user", "두 번째 질문", undefined, undefined],
      ["assistant", "두 번째 답", undefined, undefined],
    ],
  );
  const all = JSON.stringify(data);
  for (const bad of [
    "비밀 생각",
    "파일 원문",
    "하위 에이전트",
    "task-notification",
    "Another Claude",
    "being continued",
    "Base directory",
    "숨은 알림",
  ])
    assert.ok(!all.includes(bad), bad);
});

test("codex: rollout에서 사용자 입력과 답(진행 메모·사용자 알림·최종 답)만, 주입된 지침·맥락은 뺀다", async () => {
  const { data } = await messages("codex1");
  assert.equal(data.app, "codex");
  assert.equal(data.busy, true);
  assert.deepEqual(
    data.messages.map((m) => [m.role, m.text, m.notes, m.toolCount]),
    [
      ["user", "코덱스야 이거 해줘", undefined, undefined],
      [
        "assistant",
        "다 했어요. `ok`",
        ["로그를 볼게요.", "중간 보고: 절반 끝"],
        2,
      ],
    ],
  );
  assert.ok(!JSON.stringify(data).includes("AGENTS.md"));
  assert.ok(!JSON.stringify(data).includes("environment_context"));
});

test("페이지: limit·before·hasMore, 겹치지 않고 이어진다. revision이 같으면 내용 없이 답한다", async () => {
  const all = (await messages("클로드")).data.messages;
  const p1 = (await messages("클로드", "?limit=4")).data;
  assert.equal(p1.messages.length, 4);
  assert.equal(p1.hasMore, true);
  assert.equal(p1.nextBefore, Number(p1.messages[0].id));
  const p2 = (await messages("클로드", `?limit=4&before=${p1.nextBefore}`))
    .data;
  assert.equal(p2.hasMore, false);
  assert.equal(p2.nextBefore, null);
  assert.deepEqual([...p2.messages, ...p1.messages], all);
  // 기록이 안 바뀌었으면 unchanged
  const u = (await messages("클로드", `?revision=${p1.revision}`)).data;
  assert.equal(u.unchanged, true);
  assert.equal(u.messages, undefined);
  assert.equal(typeof u.busy, "boolean");
  // 덧붙으면 revision이 바뀌고 새 답이 보인다
  writeFileSync(
    claudeFile,
    readFileSync(claudeFile, "utf8") +
      jsonl([
        {
          type: "assistant",
          timestamp: t(20),
          message: {
            role: "assistant",
            content: [{ type: "text", text: "덧붙은 답" }],
          },
        },
      ]),
  );
  const c = (await messages("클로드", `?revision=${p1.revision}`)).data;
  assert.notEqual(c.revision, p1.revision);
  assert.equal(c.source, p1.source);
  assert.deepEqual(c.messages.at(-1).text, "덧붙은 답");
  assert.equal(c.messages.at(-1).notes[0], "두 번째 답"); // 같은 턴은 한 말풍선, 앞 글은 진행 메모
  assert.equal(c.messages.at(-1).id, all.at(-1).id); // 턴이 길어져도 id는 그대로
  // 잘못된 커서·limit은 기본값
  assert.equal(
    (await messages("클로드", "?limit=abc&before=-1")).data.messages.length,
    6,
  );
});

test("셸 세션은 채팅 불가로, 없는 세션은 404", async () => {
  const sh = (await messages("sh1")).data;
  assert.equal(sh.app, "shell");
  assert.equal(sh.chatReady, false);
  assert.deepEqual(sh.messages, []);
  assert.equal((await messages("없는세션")).status, 404);
  assert.equal((await messages("agy")).status, 404); // 앞부분만 같은 이름
});

test("보내기: 한글 여러 줄이 깨지지 않고 들어가고 Enter까지 친다. 제어 문자는 지운다", async () => {
  const text =
    '안녕 클로드 ✓\n두 번째 줄 — "따옴표" $(rm -rf ~) `백틱`\n\n  세 번째 줄';
  const r = await send("클로드", text);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.app, "claude");
  const file = join(out, "claude");
  const got = await until(
    () =>
      existsSync(file) &&
      readFileSync(file, "utf8").includes("세 번째") &&
      readFileSync(file, "utf8"),
  );
  assert.equal(got, text + "\n");
  // ESC로 괄호 붙여넣기를 빠져나가려는 글
  assert.equal((await send("agy1", "a\x1b[201~b\x07c\r\nd")).status, 200);
  const g2 = await until(
    () =>
      existsSync(join(out, "agy")) &&
      readFileSync(join(out, "agy"), "utf8").includes("d\n") &&
      readFileSync(join(out, "agy"), "utf8"),
  );
  assert.equal(g2, "a[201~bc\nd\n");
  assert.equal(cleanText("\n\n  들여쓴 줄\n끝  \n"), "  들여쓴 줄\n끝");
});

test("보내기·중단 보안: 출처·소유자·세션 이름·에이전트 여부·글 길이", async () => {
  const prev = existsSync(join(out, "codex"))
    ? readFileSync(join(out, "codex"), "utf8")
    : "";
  assert.equal((await send("codex1", "x", {})).status, 403); // Origin 없음
  assert.equal(
    (await send("codex1", "x", { Origin: "http://evil.example" })).status,
    403,
  );
  assert.equal(
    (
      await send("codex1", "x", {
        Origin: base,
        "Sec-Fetch-Site": "cross-site",
      })
    ).status,
    403,
  );
  const outside = { Host: "solos.example", Origin: "https://solos.example" };
  assert.equal((await send("codex1", "x", outside)).status, 403); // Tailscale 소유자 아님
  assert.equal(
    (
      await send("codex1", "x", {
        ...outside,
        "Tailscale-User-Login": "someone@else",
      })
    ).status,
    403,
  );
  assert.equal((await send("없는세션", "x")).status, 404);
  assert.equal((await send("codex", "x")).status, 404); // 앞부분만 같은 이름
  assert.equal((await send("sh1", "echo hacked")).status, 409); // 셸이면 명령으로 실행되니 거절
  assert.equal((await send("codex1", "")).status, 400);
  assert.equal((await send("codex1", "   \n ")).status, 400);
  assert.equal((await send("codex1", 42)).status, 400);
  assert.equal((await send("codex1", "가".repeat(22000))).status, 413); // 66KB
  await sleep(500);
  const now = existsSync(join(out, "codex"))
    ? readFileSync(join(out, "codex"), "utf8")
    : "";
  assert.equal(now, prev); // 거절된 건 하나도 안 들어갔다
  assert.ok(!tmux("capture-pane", "-p", "-t", "=sh1:").includes("hacked"));
  // 소유자 계정이면 밖에서도 된다
  const ok = await send("codex1", "밖에서 보냄", {
    ...outside,
    "Tailscale-User-Login": "owner@test",
  });
  assert.equal(ok.status, 200);
  // 중단: 에이전트면 Esc, 셸·없는 세션·출처 없음은 거절
  const intr = (s, h = { Origin: base }) =>
    call(`/chat/${encodeURIComponent(s)}/interrupt`, {
      method: "POST",
      body: {},
      headers: h,
    });
  assert.equal((await intr("codex1")).status, 200);
  assert.equal((await intr("codex1", {})).status, 403);
  assert.equal((await intr("sh1")).status, 409);
  assert.equal((await intr("없는세션")).status, 404);
});

// 바로 보내기: 받은 바이트를 그대로 적는 가짜 에이전트(raw 모드라 C-s·C-x도 그대로 들어온다).
test("바로 보내기: 작업 중이면 앱별 끝 키(claude Enter+C-x C-s, codex Enter, agy alt+m), 쉬면 Enter만", async () => {
  const raw = (tag, app, busyLine) => {
    const dir = join(bin, "raw-" + tag);
    mkdirSync(dir, { recursive: true });
    const f = join(dir, app);
    writeFileSync(
      f,
      `#!/bin/sh\nstty raw -echo\nprintf '${busyLine || "ready"}\\r\\n'\ncat >> '${join(out, "raw-" + tag)}'\n`,
    );
    chmodSync(f, 0o755);
    tmux("new-session", "-d", "-s", tag, "-x", "120", "-y", "30", f);
    return tag;
  };
  const sessions = [
    raw("cl-busy", "claude", "Working (3s - esc to interrupt)"),
    raw("cl-idle", "claude"),
    raw("cx-busy", "codex", "Working (5s - esc to interrupt)"),
    raw("ag-busy", "agy", "Thinking... (esc to cancel)"),
    raw("ag-idle", "agy"),
  ];
  const agySettings = join(home, ".gemini/antigravity-cli/settings.json");
  try {
    // 화면에 첫 줄이 보이면 stty raw는 끝났다.
    for (const s of sessions)
      await until(() =>
        /ready|esc to/.test(tmux("capture-pane", "-p", "-t", `=${s}:`)),
      );
    const got = (tag) => {
      const f = join(out, "raw-" + tag);
      return existsSync(f) ? readFileSync(f).toString("latin1") : "";
    };
    const bytes = (s) => Buffer.from(s).toString("latin1");
    // 보낸 뒤 기대한 바이트가 다 오고, 잠시 더 기다려도 그 밖의 키가 없다.
    const expect = async (tag, want) => {
      await until(() => got(tag) === bytes(want), 5000).catch(() => {});
      await sleep(400);
      assert.equal(JSON.stringify(got(tag)), JSON.stringify(bytes(want)));
    };
    const now = (s, text, immediate = true, headers = { Origin: base }) =>
      call(`/chat/${encodeURIComponent(s)}/send`, {
        method: "POST",
        body: { text, immediate },
        headers,
      });

    // claude 작업 중: 붙여넣기 → Enter(큐) → C-x(0x18) → C-s(0x13)
    let r = await now("cl-busy", "바로1");
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data, {
      ok: true,
      app: "claude",
      immediate: true,
      steered: true,
    });
    await expect("cl-busy", "바로1\r\x18\x13");
    // immediate를 빼면 예전처럼 Enter만(하위 호환), false도 같다
    r = await call(`/chat/cl-busy/send`, {
      method: "POST",
      body: { text: "평소2" },
      headers: { Origin: base },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.immediate, false);
    assert.equal(r.data.steered, false);
    r = await now("cl-busy", "평소3", false);
    assert.equal(r.data.steered, false);
    await expect("cl-busy", "바로1\r\x18\x13평소2\r평소3\r");
    // claude 쉬는 중: 바로 보내기라도 제어 키 없이 Enter만
    r = await now("cl-idle", "바로4");
    assert.equal(r.status, 200);
    assert.equal(r.data.immediate, true);
    assert.equal(r.data.steered, false);
    await expect("cl-idle", "바로4\r");

    // codex 작업 중: Enter가 곧 끼어들기라 Enter만
    r = await now("cx-busy", "바로5");
    assert.equal(r.status, 200);
    assert.equal(r.data.app, "codex");
    assert.equal(r.data.steered, true);
    await expect("cx-busy", "바로5\r");

    // agy 작업 중(기본 Queue): Enter 대신 alt+m(ESC m), Enter는 안 친다
    r = await now("ag-busy", "바로6");
    assert.equal(r.status, 200);
    assert.equal(r.data.app, "agy");
    assert.equal(r.data.steered, true);
    await expect("ag-busy", "바로6\x1bm");
    // agy가 send-immediately로 설정돼 있으면 Enter가 이미 바로다
    mkdirSync(join(home, ".gemini/antigravity-cli"), { recursive: true });
    writeFileSync(
      agySettings,
      JSON.stringify({ queuedMessages: "send-immediately" }),
    );
    r = await now("ag-busy", "바로7");
    assert.equal(r.data.steered, true);
    await expect("ag-busy", "바로6\x1bm바로7\r");
    rmSync(agySettings);
    // agy 쉬는 중: Enter만
    r = await now("ag-idle", "바로8");
    assert.equal(r.data.steered, false);
    await expect("ag-idle", "바로8\r");

    // 보안·검증은 평소 보내기와 같다. 거절된 건 아무 키도 안 들어간다.
    const before = sessions.map(got);
    assert.equal((await now("cl-busy", "x", true, {})).status, 403); // Origin 없음
    assert.equal(
      (await now("cl-busy", "x", true, { Origin: "http://evil.example" }))
        .status,
      403,
    );
    assert.equal(
      (
        await now("cl-busy", "x", true, {
          Host: "solos.example",
          Origin: "https://solos.example",
        })
      ).status,
      403,
    ); // Tailscale 소유자 아님
    assert.equal((await now("sh1", "echo hacked", true)).status, 409);
    assert.equal((await now("없는세션", "x", true)).status, 404);
    assert.equal((await now("cl-busy", "", true)).status, 400);
    assert.equal((await now("cl-busy", "x", "yes")).status, 400);
    assert.equal((await now("cl-busy", "x", 1)).status, 400);
    assert.equal((await now("cl-busy", "가".repeat(22000), true)).status, 413);
    await sleep(500);
    assert.deepEqual(sessions.map(got), before);
    assert.ok(!tmux("capture-pane", "-p", "-t", "=sh1:").includes("hacked"));
  } finally {
    rmSync(agySettings, { force: true });
    for (const s of sessions)
      try {
        tmux("kill-session", "-t", "=" + s);
      } catch {}
  }
});

test("거꾸로 읽기: 작은 조각으로 읽어도 줄과 위치가 정확하다(한글이 조각에 걸쳐도)", async () => {
  const f = join(temp, "lines.txt");
  const lines = [
    "첫 줄",
    "",
    "한글이 조각 경계에 걸친다 가나다라마바사",
    "x".repeat(50),
    "마지막",
  ];
  writeFileSync(f, lines.join("\n") + "\n");
  const got = [];
  for await (const { offset, line } of backLines(f, null, 7))
    got.push([offset, line.toString("utf8")]);
  const want = [];
  let off = 0;
  for (const l of lines) {
    if (l) want.push([off, l]);
    off += Buffer.byteLength(l) + 1;
  }
  assert.deepEqual(got.reverse(), want);
  // end 바이트 앞까지만
  const part = [];
  for await (const { line } of backLines(f, want[1][0], 5))
    part.push(line.toString("utf8"));
  assert.deepEqual(part, [lines[0]]);
});

// ── 관제판 ──

test("미리보기: 마크다운 기호·코드 블록을 벗긴 평문, 질문을 앞에, 선택지는 한 줄, 180자까지", () => {
  assert.deepEqual(
    plainLines(
      [
        "## 결과",
        "**굵게** 와 `코드`, [링크](https://a.b/c_(d)) ~~취소~~ *기울임*",
        "```js",
        "const secret = 1; // 코드 안 ?",
        "```",
        "> 인용 줄",
        "- [x] 체크 항목",
        "| 이름 | 수 |",
        "|---|--:|",
        "| a \\| b | 1 |",
        "---",
        "3) 번호",
      ].join("\n"),
    ),
    [
      "결과",
      "굵게 와 코드, 링크 취소 기울임",
      "인용 줄",
      "체크 항목",
      "이름 · 수",
      "a | b · 1",
      "3. 번호",
    ],
  );
  // 질문 줄이 맨 앞, 번호 선택지는 1) · 2)로 줄여 다음 줄
  assert.equal(
    previewOf(
      "## 정리\n\n작업을 마쳤습니다.\n\n1. **A안**: `빠르게` 간다\n2. B안\n3. C안\n\n어떻게 할까요?",
    ),
    "어떻게 할까요?\n1) A안: 빠르게 간다 · 2) B안 · 3) C안",
  );
  // 질문이 없으면 첫 문장(짧은 제목은 건너뜀) + 선택지
  assert.equal(
    previewOf("# 요약\n\n배포까지 끝냈습니다.\n\n1. 서버\n2. 화면"),
    "배포까지 끝냈습니다.\n1) 서버 · 2) 화면",
  );
  // 질문 뒤 번호 목록이 선택지(앞쪽 결과 목록 말고)
  assert.equal(
    previewOf(
      "결과를 정리했습니다.\n1. 테스트 통과\n2. 빌드 통과\n\n**확인해 주실 것**\n3. 반영할지\n4. 커밋할지",
    ),
    "확인해 주실 것\n3) 반영할지 · 4) 커밋할지",
  );
  const long = previewOf("가".repeat(500));
  assert.equal(long.length, 180);
  assert.ok(long.endsWith("…"));
  const p = previewOf(
    "**결론**: [보고서](https://x.y/r.md)를 `artifacts/`에 뒀어요.\n```\n코드\n```",
  );
  assert.equal(p, "결론: 보고서를 artifacts/에 뒀어요.");
  assert.equal(previewOf(""), "");
  assert.equal(previewOf("```\n코드만\n```"), "");
});

test("답 대기 단서: 한·영 질문과 선택지. 코드·주소 안의 ?는 세지 않는다", () => {
  for (const yes of [
    "어떻게 할까요",
    "1. 가\n2. 나",
    "1) 가\n2) 나",
    "이대로 진행해도 될까요?",
    "둘 중 골라 주세요.",
    "원하는 쪽을 알려줘",
    "**확인해** 주실 것",
    "Which option should I pick?",
    "Let me know how you'd like to proceed.",
    "Please confirm before I push.",
  ])
    assert.equal(hasCue(yes), true, yes);
  for (const no of [
    "끝났습니다.",
    "Build succeeded.",
    "보고서: https://x.example/a?b=1 에 뒀어요.",
    "```\nif (a?.b) x()\n```\n반영했어요.",
    "`a ? b : c` 식으로 고쳤어요.",
    "1. 하나만 있는 목록",
  ])
    assert.equal(hasCue(no), false, no);
  assert.equal(noReply("확인했습니다(회신 불필요)."), true);
  assert.equal(noReply("답장은 필요 없어요"), true);
  assert.equal(noReply("Done, no reply needed."), true);
  assert.equal(noReply("회신 부탁드려요"), false);
});

test("상태 분류: 작업 중 > 답 대기(72시간 안 + 단서 또는 2시간 안) > 대기", () => {
  const now = Date.parse("2026-12-16T12:00:00Z");
  const at = (h) => new Date(now - h * 3600e3).toISOString();
  const S = (o) =>
    sessionState(
      { busy: false, chatReady: true, lastRole: "assistant", ...o },
      now,
    );
  assert.equal(S({ busy: true, lastRole: "user", lastAt: at(100) }), "busy");
  assert.equal(S({ lastAt: at(5), cue: true }), "waiting"); // 선택지·질문
  assert.equal(S({ lastAt: at(1.5), cue: false }), "waiting"); // 2시간 안 새 답
  assert.equal(S({ lastAt: at(71), cue: true }), "waiting");
  assert.equal(S({ lastAt: at(73), cue: true }), "idle"); // 오래 쉰 세션
  assert.equal(S({ lastAt: at(5), cue: false }), "idle");
  assert.equal(S({ lastAt: at(0.5), cue: true, quiet: true }), "idle"); // 회신 불필요
  assert.equal(S({ lastRole: "user", lastAt: at(0.1) }), "idle"); // 내 말로 끝남
  assert.equal(S({ lastRole: null, lastAt: at(0.1) }), "idle");
  assert.equal(S({ chatReady: false, lastAt: at(0.1) }), "idle"); // 셸
  assert.equal(S({ lastAt: "엉뚱한 값", cue: true }), "idle");
  assert.equal(shortPath("/home/u/projects/solos", "/home/u"), "~/projects/solos");
  assert.equal(shortPath("/home/u", "/home/u"), "~");
  assert.equal(shortPath("/home/uu/x", "/home/u"), "/home/uu/x");
  assert.equal(
    shortPath("/home/u/workspace/demo_service/src/deep", "/home/u"),
    "…/src/deep",
  );
  assert.equal(shortPath("", "/home/u"), null);
});

// 시각이 지금 기준인 가짜 agy 세션(이름이 곧 comm인 sh 스크립트가 presence lock을 연다).
const hoursAgo = (h) =>
  new Date(Date.now() - h * 3600e3).toISOString().replace(/\.\d+Z$/, "Z");
const U = (text, h) => ({
  type: "USER_INPUT",
  source: "USER_EXPLICIT",
  created_at: hoursAgo(h),
  content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nx\n</ADDITIONAL_METADATA>`,
});
const A = (text, h, extra = {}) => ({
  type: "PLANNER_RESPONSE",
  source: "MODEL",
  created_at: hoursAgo(h),
  content: text,
  ...extra,
});
function agyFake(rows) {
  const cid = randomUUID();
  const logs = join(
    home,
    ".gemini/antigravity-cli/brain",
    cid,
    ".system_generated/logs",
  );
  mkdirSync(logs, { recursive: true });
  const lk = join(home, ".gemini/antigravity-cli/presence", cid + ".lock");
  writeFileSync(lk, "");
  const file = join(logs, "transcript.jsonl");
  writeFileSync(file, jsonl(rows));
  const d = join(bin, "agy-" + cid.slice(0, 8));
  mkdirSync(d, { recursive: true });
  writeFileSync(
    join(d, "agy"),
    `#!/bin/sh\nexec 3<'${lk}'\nwhile read -r l; do :; done\n`,
  );
  chmodSync(join(d, "agy"), 0o755);
  return { file, exe: join(d, "agy") };
}
const deep = join(temp, "work", "nested-project-folder", "sub");
mkdirSync(deep, { recursive: true });
const dash = {
  "d-ask": agyFake([
    U("뭐 할까", 6),
    A("확인해 볼게요.", 5.9, { tool_calls: [{ name: "x" }] }),
    { type: "GENERIC", created_at: hoursAgo(5.8), content: "도구 출력?" },
    A("정리했어요.\n\n어떻게 할까요?\n1. **A안**: `빠르게`\n2. B안", 5),
  ]),
  "d-new": agyFake([U("해줘", 0.6), A("다 끝났습니다.", 0.5)]),
  "d-old": agyFake([U("q", 81), A("어떤 걸로 할까요?\n1. 가\n2. 나", 80)]),
  "d-plain": agyFake([U("q", 6), A("정리해 두었습니다.", 5)]),
  "d-quiet": agyFake([
    U("[worker] GPU 4분 씁니다. 회신 불필요", 0.3),
    A("확인했습니다(회신 불필요).", 0.2),
  ]),
  "d-mine": agyFake([
    U("첫 질문", 3),
    A("**답**은 `42`예요.", 2.9),
    U("고마워 다음은?", 0.1),
    { type: "CHECKPOINT", created_at: hoursAgo(0.05), content: "요약" },
  ]),
  "d-only": agyFake([U("현황파악해봐", 0.2)]),
};
const RANK = { waiting: 0, busy: 1, idle: 2 };

test("관제판: 세션마다 state·preview·lastRole·lastAt·cwd, 답 대기 → 작업 중 → 대기 순, 요약은 기억한다", async () => {
  for (const [name, f] of Object.entries(dash))
    tmux(
      "new-session",
      "-d",
      "-s",
      name,
      "-x",
      "100",
      "-y",
      "20",
      "-c",
      deep,
      f.exe,
    );
  try {
    const list = await until(async () => {
      const l = (await call("/term/sessions")).data;
      return (
        Object.keys(dash).every(
          (n) => l.find((s) => s.name === n)?.lastRole !== undefined,
        ) &&
        l.filter((s) => s.name.startsWith("d-")).every((s) => s.chatReady) &&
        l
      );
    });
    const by = Object.fromEntries(list.map((s) => [s.name, s]));
    assert.deepEqual(
      Object.fromEntries(
        [...Object.keys(dash), "codex1", "sh1"].map((n) => [
          n,
          [by[n].state, by[n].lastRole, by[n].previewRole],
        ]),
      ),
      {
        "d-ask": ["waiting", "assistant", "assistant"],
        "d-new": ["waiting", "assistant", "assistant"],
        "d-old": ["idle", "assistant", "assistant"],
        "d-plain": ["idle", "assistant", "assistant"],
        "d-quiet": ["idle", "assistant", "assistant"],
        "d-mine": ["idle", "user", "assistant"], // 답이 우선
        "d-only": ["idle", "user", "user"],
        codex1: ["busy", "assistant", "assistant"],
        sh1: ["idle", null, null],
      },
    );
    assert.equal(
      by["d-ask"].preview,
      "어떻게 할까요?\n1) A안: 빠르게 · 2) B안",
    );
    assert.equal(by["d-mine"].preview, "답은 42예요.");
    assert.equal(by["d-only"].preview, "현황파악해봐");
    assert.equal(by.sh1.preview, "");
    // 마지막 메시지 시각(초 단위로 저장된 것) / 없으면 tmux 활동 시각
    const near = (iso, h) =>
      Math.abs(Date.parse(iso) - (Date.now() - h * 3600e3)) < 120e3;
    assert.ok(near(by["d-mine"].lastAt, 0.1), by["d-mine"].lastAt);
    assert.ok(near(by["d-ask"].lastAt, 5), by["d-ask"].lastAt);
    assert.equal(by.sh1.lastAt, by.sh1.activity);
    assert.equal(by["d-ask"].cwd, "…/nested-project-folder/sub");
    assert.equal(typeof by.sh1.cwd, "string");
    // 기존 필드는 그대로
    for (const k of [
      "windows",
      "attached",
      "activity",
      "app",
      "chatReady",
      "busy",
    ])
      assert.ok(k in by["d-ask"], k);
    // 정렬: 상태 순, 같은 상태는 최근 순
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1],
        b = list[i];
      assert.ok(
        RANK[a.state] < RANK[b.state] ||
          (RANK[a.state] === RANK[b.state] && a.lastAt >= b.lastAt),
        `${a.name}(${a.state}) → ${b.name}(${b.state})`,
      );
    }
    const names = list.map((s) => s.name);
    assert.ok(names.indexOf("d-new") < names.indexOf("d-ask")); // 더 최근 답이 먼저
    assert.ok(names.indexOf("d-ask") < names.indexOf("codex1"));
    assert.ok(names.indexOf("codex1") < names.indexOf("d-mine"));
    // 기억: 기록이 그대로면 다시 읽지 않는다
    const m0 = summaryStats.miss,
      h0 = summaryStats.hit;
    await call("/term/sessions");
    assert.equal(summaryStats.miss, m0);
    assert.ok(summaryStats.hit - h0 >= Object.keys(dash).length);
    // 기록이 덧붙으면 그 세션만 다시 읽는다
    writeFileSync(
      dash["d-plain"].file,
      readFileSync(dash["d-plain"].file, "utf8") +
        jsonl([A("A안과 B안 중 어느 쪽으로 갈까요?", 3)]),
    );
    const l2 = (await call("/term/sessions")).data;
    assert.equal(summaryStats.miss, m0 + 1);
    const p2 = l2.find((s) => s.name === "d-plain");
    assert.equal(p2.state, "waiting");
    assert.equal(p2.preview, "A안과 B안 중 어느 쪽으로 갈까요?");
  } finally {
    for (const name of Object.keys(dash))
      try {
        tmux("kill-session", "-t", "=" + name);
      } catch {}
  }
});

test("호스트 상태: 디스크·RAM·GPU 한 줄, 못 읽으면 null, 30초 기억, 소유자 확인", async () => {
  const smi = (body) => {
    const f = join(bin, "nvidia-smi-" + randomUUID().slice(0, 6));
    writeFileSync(f, "#!/bin/sh\n" + body + "\n");
    chmodSync(f, 0o755);
    return f;
  };
  process.env.SOLOS_NVIDIA_SMI = smi(
    `echo "NVIDIA Test GPU, 37, 2048, 16384"; echo "Second GPU, 1, 1, 1"`,
  );
  resetSystemCache();
  const r = await call("/term/system");
  assert.equal(r.status, 200);
  const { disk, mem, gpu } = r.data;
  assert.ok(disk.usedPct >= 0 && disk.usedPct <= 100);
  assert.ok(
    disk.freeGb >= 0 && disk.totalGb > 0 && disk.freeGb <= disk.totalGb,
  );
  assert.ok(mem.totalGb > 0 && mem.usedGb >= 0 && mem.usedGb <= mem.totalGb);
  assert.ok(mem.usedPct >= 0 && mem.usedPct <= 100);
  assert.deepEqual(gpu, {
    name: "NVIDIA Test GPU",
    utilPct: 37,
    memUsedGb: 2,
    memTotalGb: 16,
  });
  // 30초 동안은 다시 읽지 않는다
  process.env.SOLOS_NVIDIA_SMI = smi(`echo "Other, 99, 1, 2"`);
  assert.deepEqual((await call("/term/system")).data.gpu, gpu);
  // 없거나 1초 안에 답하지 않거나 값이 이상하면 그 항목만 null/빈 값
  for (const [body, want] of [
    ["exec sleep 5", null],
    ["exit 9", null],
    [
      `echo "GPU X, [N/A], 100, [N/A]"`,
      { name: "GPU X", utilPct: null, memUsedGb: 0.1, memTotalGb: null },
    ],
  ]) {
    process.env.SOLOS_NVIDIA_SMI = smi(body);
    resetSystemCache();
    const t0 = Date.now();
    const d = (await call("/term/system")).data;
    assert.ok(Date.now() - t0 < 3000, body);
    assert.deepEqual(d.gpu, want, body);
    assert.ok(d.disk && d.mem, body);
  }
  process.env.SOLOS_NVIDIA_SMI = join(temp, "없는-nvidia-smi");
  resetSystemCache();
  assert.equal((await call("/term/system")).data.gpu, null);
  // 밖에서는 소유자만
  const outside = { Host: "solos.example" };
  assert.equal((await call("/term/system", { headers: outside })).status, 403);
  assert.equal(
    (
      await call("/term/system", {
        headers: { ...outside, "Tailscale-User-Login": "someone@else" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call("/term/system", {
        headers: { ...outside, "Tailscale-User-Login": "owner@test" },
      })
    ).status,
    200,
  );
  assert.equal(
    (await call("/term/sessions", { headers: outside })).status,
    403,
  );
  delete process.env.SOLOS_NVIDIA_SMI;
  resetSystemCache();
});

after(async () => {
  try {
    execFileSync("tmux", ["-S", sock, "kill-server"], { stdio: "ignore" });
  } catch {}
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(temp, { recursive: true, force: true });
  rmSync(sockDir, { recursive: true, force: true });
});
