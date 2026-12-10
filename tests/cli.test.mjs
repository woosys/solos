import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const temp = mkdtempSync(join(tmpdir(), "solos-cli-"));
process.env.SOLOS_DATA_DIR = temp;
const { app } = await import("../server/index.mjs");
const { db } = await import("../server/db.mjs");
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const url = "http://127.0.0.1:" + server.address().port;
const cli = fileURLToPath(new URL("../cli/solos.ts", import.meta.url));
// 서버가 같은 프로세스에 있으니 동기 실행 대신 비동기로 부른다.
const solos = (...args) =>
  new Promise((resolve) =>
    execFile(
      process.execPath,
      ["--no-warnings", cli, ...args],
      { env: { ...process.env, SOLOS_URL: url, SOLOS_LANG: "ko" } },
      (err, stdout, stderr) =>
        resolve({ code: err ? err.code : 0, out: stdout, err: stderr }),
    ),
  );
const solosEn = (...args) =>
  new Promise((resolve) =>
    execFile(
      process.execPath,
      ["--no-warnings", cli, ...args],
      { env: { ...process.env, SOLOS_URL: url, SOLOS_LANG: "en" } },
      (err, stdout, stderr) =>
        resolve({ code: err ? err.code : 0, out: stdout, err: stderr }),
    ),
  );
const json = async (...args) => JSON.parse((await solos(...args, "--json")).out);
const local = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plus = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return local(d);
};

test("add: 카테고리·마감·우선순위, 종일·시간 일정, 신경 쓸 것", async () => {
  const t = await json(
    "add",
    "팀 구하기",
    "-c",
    "커리어",
    "--due",
    "내일",
    "--high",
  );
  assert.equal(t.area_id, "career");
  assert.equal(t.due_date, plus(1));
  assert.equal(t.priority, "high");
  const e = await json(
    "add",
    "해커톤 접수",
    "--event",
    "-c",
    "career",
    "--date",
    "+3~+5",
  );
  assert.deepEqual(
    [e.kind, e.start_date, e.end_date],
    ["event", plus(3), plus(5)],
  );
  const m = await json(
    "add",
    "랩미팅",
    "--event",
    "-c",
    "연구",
    "--at",
    "내일 14:00",
    "--until",
    "15:30",
  );
  assert.equal(new Date(m.start_at).getHours(), 14);
  assert.equal(new Date(m.end_at).getMinutes(), 30);
  const w = await json(
    "add",
    "대출 만기",
    "--watch",
    "-c",
    "돈",
    "--check",
    "오늘",
    "--link",
    "~/notes/loan.md",
  );
  assert.deepEqual(
    [w.kind, w.next_check, w.links],
    ["watch", plus(0), ["~/notes/loan.md"]],
  );
  const h = await json("add", "치과", "-c", "건강");
  assert.equal(h.area_id, "health");
});

test("ls: 오늘 화면, 카테고리, 7일", async () => {
  const today = await json("ls");
  assert.deepEqual(
    today.watch.map((t) => t.title),
    ["대출 만기"],
  );
  assert.ok(today.week.some((t) => t.title === "팀 구하기"));
  const plain = await solos();
  assert.match(plain.out, /확인할 때 된 것/);
  assert.match(plain.out, /[0-9a-f]{6} {2}신경 쓸 것 대출 만기/);
  const career = await json("ls", "-c", "커리어");
  assert.deepEqual(career.map((t) => t.title).sort(), [
    "팀 구하기",
    "해커톤 접수",
  ]);
  const week = await json("ls", "--week");
  assert.deepEqual(
    week.map((t) => t.title),
    ["팀 구하기", "랩미팅", "해커톤 접수"],
  );
});

test("done·undo·edit·rm·restore를 짧은 id로 한다", async () => {
  const id = db.prepare("SELECT id FROM tasks WHERE title='치과'").get().id;
  const short = id.slice(0, 6);
  assert.equal((await json("done", short)).status, "done");
  assert.equal((await json("undo", short)).status, "todo");
  const e = await json("edit", short, "--title", "치과 예약", "--due", "+2");
  assert.deepEqual([e.title, e.due_date], ["치과 예약", plus(2)]);
  assert.equal((await json("edit", short, "--due", "none")).due_date, null);
  const rm = await solos("rm", short);
  assert.match(rm.out, /휴지통/);
  assert.equal((await json("ls", "--trash")).length, 1);
  assert.equal((await json("restore", short)).deleted_at, null);
});

test("잘못된 입력은 이유를 말하고 실패한다", async () => {
  for (const [args, msg] of [
    [["add", "x", "-c", "없는곳"], /카테고리를 모르겠어요/],
    [["add", "x", "--due", "13-45"], /날짜/],
    [["add", "x", "--event"], /일정에는 날짜나 시간이 필요/],
    [["add", "x", "--event", "--due", "내일"], /--date나 --at/],
    [["done", "zz"], /찾지 못했어요/],
    [["add"], /제목을 적어/],
    [["frobnicate"], /모르는 명령/],
    [["ls", "--nope"], /Unknown option/],
  ]) {
    const r = await solos(...args);
    assert.equal(r.code, 1, args.join(" "));
    assert.match(r.err, msg, args.join(" "));
  }
});

test("find·기간 조회는 지난 일정·완료까지 본다", async () => {
  await json(
    "add",
    "작년 면접",
    "--event",
    "-c",
    "커리어",
    "--date",
    plus(-400),
  );
  const prep = await json("add", "면접 준비", "--due", plus(-2));
  await json("done", prep.id);
  const memo = await json(
    "add",
    "자소서",
    "-c",
    "커리어",
    "--note",
    "면접 질문 정리",
  );
  await solos("rm", memo.id);

  const titles = async (...a) => (await json(...a)).map((t) => t.title);
  assert.deepEqual(await titles("find", "면접"), [
    "작년 면접",
    "면접 준비",
    "자소서",
  ]);
  assert.deepEqual(await titles("find", "면접", "-c", "커리어"), [
    "작년 면접",
    "자소서",
  ]);
  assert.deepEqual(await titles("find", "면접", "질문"), ["자소서"]);
  const plain = await solos("find", "면접");
  assert.match(plain.out, new RegExp(`${plus(-400).slice(0, 4)}년 `));
  assert.match(plain.out, /자소서 .*휴지통/);
  assert.match((await solos("find", "없는말")).out, /찾지 못했어요/);

  assert.deepEqual(await titles("ls", "--from", plus(-2)), ["면접 준비"]);
  assert.deepEqual(await titles("ls", "--from", plus(-400), "--to", plus(1)), [
    "작년 면접",
    "면접 준비",
    "팀 구하기",
    "랩미팅",
  ]);
  assert.deepEqual(await titles("ls", "--to", plus(1)), [
    "팀 구하기",
    "랩미팅",
  ]);
  for (const [args, msg] of [
    [["find"], /찾을 말/],
    [["ls", "--from", "11-31"], /날짜를 모르겠어요/],
    [["ls", "--from", plus(1), "--to", plus(-1)], /기간을 확인/],
  ]) {
    const r = await solos(...args);
    assert.equal(r.code, 1, args.join(" "));
    assert.match(r.err, msg, args.join(" "));
  }
});

test("project add: 만들고 바로 -p로 쓴다", async () => {
  const p = await json(
    "project",
    "add",
    "demo_cache",
    "-c",
    "연구",
    "--note",
    "캐시 실험",
  );
  assert.deepEqual(
    [p.name, p.area_id, p.description],
    ["demo_cache", "research", "캐시 실험"],
  );
  const t = await json("add", "실험", "-p", "demo");
  assert.deepEqual([t.project_id, t.area_id], [p.id, "research"]);
  const dup = await solos("project", "add", "Demo_Cache");
  assert.equal(dup.code, 1);
  assert.match(dup.err, /이미 있는/);
});

test("notify: 제목이 없거나 기기가 없으면 이유를 말한다", async () => {
  for (const [args, msg] of [
    [["notify"], /알림 제목을 적어/],
    [["notify", "실험 끝", "결과"], /알림 받을 기기가 없어요/],
  ]) {
    const r = await solos(...args);
    assert.equal(r.code, 1, args.join(" "));
    assert.match(r.err, msg, args.join(" "));
  }
});

test("send: 파일과 함께 받은함에 넣고, inbox로 읽음 여부를 본다", async () => {
  const dir = mkdtempSync(join(tmpdir(), "solos-send-"));
  const a = join(dir, "발표.pdf"),
    b = join(dir, "note.txt");
  writeFileSync(a, "%PDF-1.4");
  writeFileSync(b, "메모");
  const r = await solos("send", "발표자료", "확인해 줘", "-f", a, "-f", b);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /보냈어요 .*발표자료 · 파일 2개/);
  assert.match(r.err, /기기가 없어서 받은함에만/);
  const [m] = await json("inbox");
  assert.deepEqual(
    [m.title, m.body, m.read_at, m.files.map((f) => [f.name, f.size])],
    [
      "발표자료",
      "확인해 줘",
      null,
      [
        ["발표.pdf", 8],
        ["note.txt", 6],
      ],
    ],
  );
  assert.match((await solos("inbox")).out, /안 읽음 {2}발표자료 · 파일 2/);
  for (const [args, msg] of [
    [["send"], /제목을 적어/],
    [["send", "x", "-f", join(dir, "없음.pdf")], /파일이 없어요/],
    [["send", "x", "-f", dir], /파일이 아니에요/],
  ]) {
    const e = await solos(...args);
    assert.equal(e.code, 1, args.join(" "));
    assert.match(e.err, msg, args.join(" "));
  }
  assert.equal((await json("inbox")).length, 1);
  rmSync(dir, { recursive: true, force: true });
});

test("files: 폰에서 올린 파일 경로를 보여준다", async () => {
  assert.match((await solos("files")).out, /올린 파일이 없어요/);
  await fetch(`${url}/api/uploads?name=${encodeURIComponent("화면.png")}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: Buffer.from("png"),
  });
  const [f] = await json("files");
  assert.match(f.path, /\/uploads\/\d{8}-\d{6}-화면\.png$/);
  assert.ok((await solos("files")).out.includes(f.path));
});

test("sync: 켜져 있지 않으면 구글을 부르지 않고 이유를 말한다", async () => {
  const r = await solos("sync");
  assert.equal(r.code, 1);
  assert.match(r.err, /연결돼 있지 않아요|꺼져 있어요/);
});

test("English CLI (SOLOS_LANG=en / --en): help·add·ls·errors output in English", async () => {
  const help = await solosEn("help");
  assert.equal(help.code, 0, help.err);
  assert.match(help.out, /self-hosted personal AI OS/);

  const added = await solosEn("add", "English CLI task", "-c", "project", "--due", "today");
  assert.equal(added.code, 0, added.err);
  assert.match(added.out, /^Added\n/);
  assert.match(added.out, /Due Today/);

  const ls = await solosEn("ls");
  assert.equal(ls.code, 0, ls.err);
  assert.match(ls.out, /Today/);
  assert.match(ls.out, /English CLI task/);

  const bad = await solosEn("frobnicate");
  assert.equal(bad.code, 1);
  assert.match(bad.err, /Unknown command/);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(temp, { recursive: true, force: true });
});
