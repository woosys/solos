import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
const temp = mkdtempSync(join(tmpdir(), "solos-term-"));
// 유닉스 소켓 경로는 108자 제한이 있어 /tmp에 짧게 둔다. 실제 tmux 세션은 건드리지 않는다.
const sockDir = mkdtempSync("/tmp/solos-tt-");
const sock = join(sockDir, "s");
process.env.SOLOS_DATA_DIR = temp;
process.env.SOLOS_TMUX_SOCKET = sock;
process.env.SOLOS_OWNER_LOGIN = "owner@test";
const { app } = await import("../server/index.mjs");
const { db } = await import("../server/db.mjs");
const { attachTerminal } = await import("../server/term.mjs");
const { notice } = await import("../server/push.mjs");
const server = app.listen(0, "127.0.0.1");
attachTerminal(server);
await new Promise((resolve) => server.once("listening", resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
const call = async (path, method = "GET", body) => {
  const r = await fetch(base + "/api" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json() };
};
// 연결되면 ws, 거절되면 HTTP 상태 코드.
const open = (
  query,
  { origin = base, headers = {}, path = "/api/term/ws" } = {},
) =>
  new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}?${query}`, {
      headers: { ...(origin ? { Origin: origin } : {}), ...headers },
    });
    ws.on("open", () => resolve(ws));
    ws.on("unexpected-response", (req, res) => resolve(res.statusCode));
    ws.on("error", () => {});
  });
const until = (ws, re, ms = 15000) =>
  new Promise((resolve, reject) => {
    let out = "";
    const t = setTimeout(
      () => reject(new Error("시간 초과: " + out.slice(-300))),
      ms,
    );
    ws.on("message", (d) => {
      out += String(d);
      if (re.test(out)) {
        clearTimeout(t);
        resolve(out);
      }
    });
  });

test("세션 만들기: 이름을 검사하고 solos 밖에서 만든다", async () => {
  assert.deepEqual((await call("/term/sessions")).data, []);
  for (const name of ["", "a b", "a.b", "a:b", "x".repeat(41), 3])
    assert.equal(
      (await call("/term/sessions", "POST", { name })).status,
      400,
      String(name),
    );
  const { status, data } = await call("/term/sessions", "POST", { name: "t1" });
  assert.equal(status, 201);
  assert.equal(data.name, "t1");
  assert.equal(
    (await call("/term/sessions", "POST", { name: "실험1" })).status,
    201,
  );
  assert.equal(
    (await call("/term/sessions", "POST", { name: "t1" })).status,
    409,
  );
  assert.deepEqual(
    (await call("/term/sessions")).data.map((s) => s.name).sort(),
    ["t1", "실험1"],
  );
  // Linux user systemd 버스가 살아 있으면 tmux 서버가 서비스 프로세스 밑이 아니라 systemd 사용자 유닛에서 돈다.
  if (
    process.platform === "linux" &&
    existsSync("/run/systemd/system") &&
    (process.env.DBUS_SESSION_BUS_ADDRESS ||
      existsSync(`/run/user/${process.getuid()}/bus`))
  ) {
    const pid = execFileSync(
      "tmux",
      ["-S", sock, "display-message", "-p", "#{pid}"],
      {
        encoding: "utf8",
      },
    ).trim();
    assert.match(
      execFileSync("cat", [`/proc/${pid}/cgroup`], { encoding: "utf8" }),
      /run-.*\.service/,
    );
  }
});

test("WebSocket은 소유자·출처·세션 이름이 맞아야 열린다", async () => {
  const q = "session=t1&cols=80&rows=24";
  assert.equal(await open(q, { origin: null }), 403);
  assert.equal(await open(q, { origin: "http://evil.example" }), 403);
  assert.equal(
    await open(q, { headers: { "Sec-Fetch-Site": "cross-site" } }),
    403,
  );
  // 밖에서 온 요청은 Tailscale 소유자 계정이어야 한다.
  const outside = {
    origin: "https://solos.example",
    headers: { Host: "solos.example" },
  };
  assert.equal(await open(q, outside), 403);
  assert.equal(
    await open(q, {
      ...outside,
      headers: { ...outside.headers, "Tailscale-User-Login": "someone@else" },
    }),
    403,
  );
  assert.equal(await open("session=없는세션"), 404);
  assert.equal(await open("session=t", {}), 404); // 앞부분만 같은 이름으로는 못 붙는다
  assert.equal(await open(q, { path: "/api/other" }), 404);
  const ws = await open(q, {
    ...outside,
    headers: { ...outside.headers, "Tailscale-User-Login": "owner@test" },
  });
  assert.ok(ws instanceof WebSocket);
  ws.close();
});

test("붙어서 명령을 보내고, 떨어져도 세션은 남는다", async () => {
  const ws = await open("session=t1&cols=100&rows=30");
  assert.ok(ws instanceof WebSocket);
  const seen = until(ws, /solos-42[\s\S]*owner-none/);
  ws.send(JSON.stringify({ t: "resize", cols: 90, rows: 20 }));
  ws.send("이건 JSON이 아님"); // 무시한다
  // solos 설정(SOLOS_*)은 셸에 넘어가지 않는다.
  // 셸(zsh)이 뜨기 전에 보낸 글자는 버려질 수 있어, 보일 때까지 2초마다 다시 보낸다.
  const cmd = JSON.stringify({
    t: "in",
    d: "echo solos-$((40+2)) owner-${SOLOS_OWNER_LOGIN:-none}\r",
  });
  ws.send(cmd);
  const again = setInterval(() => ws.send(cmd), 2000);
  await seen.finally(() => clearInterval(again));
  ws.close();
  await new Promise((r) => setTimeout(r, 300));
  const t1 = (await call("/term/sessions")).data.find((s) => s.name === "t1");
  assert.equal(t1.attached, 0);
});

test("복사 화면: 세션 글자와 폭을 주고, 없는 세션은 404", async () => {
  const { status, data } = await call("/term/capture?session=t1");
  assert.equal(status, 200);
  assert.match(data.text, /solos-42 owner-none/);
  assert.ok(!/[ \t]\n/.test(data.text) && !data.text.endsWith("\n")); // 줄 끝 공백·빈 줄 없음
  assert.ok(data.cols >= 20);
  assert.equal(typeof data.app, "string"); // 셸 이름(줄 잇기 방식 고르기)
  assert.equal((await call("/term/capture?session=없는세션")).status, 404);
  assert.equal((await call("/term/capture?session=t")).status, 404); // 앞부분만 같은 이름
  assert.equal((await call("/term/capture")).status, 404);
});

test("tmux 안에서 보낸 알림은 누르면 그 세션 터미널이 열린다", async () => {
  db.prepare("INSERT INTO push_subscriptions VALUES(?,?,?,?)").run(
    "https://push.example/t",
    "p",
    "a",
    "",
  );
  const got = [];
  const send = async (m) => (got.push(m), { sent: 1, removed: 0 });
  await notice({ title: "검토해 줘", session: "실험1" }, send);
  await notice({ title: "그냥 알림" }, send);
  assert.deepEqual(
    got.map((m) => m.url),
    ["/#/term/" + encodeURIComponent("실험1"), "/#/today"],
  );
  await assert.rejects(
    notice({ title: "x", session: "a\nb" }, send),
    (e) => e.status === 400,
  );
  db.prepare("DELETE FROM push_subscriptions").run();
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
