import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
const temp = mkdtempSync(join(tmpdir(), "solos-inbox-"));
process.env.SOLOS_DATA_DIR = temp;
const { app } = await import("../server/index.mjs");
const { db } = await import("../server/db.mjs");
const { addFile, notifyMessage } = await import("../server/inbox.mjs");
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = "http://127.0.0.1:" + server.address().port + "/api";
const call = async (path, method = "GET", body) => {
  const r = await fetch(base + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json() };
};
const put = (id, name, bytes) =>
  fetch(`${base}/messages/${id}/files?name=${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
  }).then(async (r) => ({ status: r.status, data: await r.json() }));

test("메시지를 만들고 파일을 올리면 목록에 같이 나온다", async () => {
  for (const b of [{}, { title: " " }, { title: "x".repeat(201) }])
    assert.equal((await call("/messages", "POST", b)).status, 400);
  const { status, data: m } = await call("/messages", "POST", {
    title: " 발표자료 ",
    body: "확인해 줘\nhttps://example.com",
  });
  assert.equal(status, 201);
  assert.deepEqual([m.title, m.read_at, m.files], ["발표자료", null, []]);
  const pdf = await put(m.id, "../../etc/발표.pdf", Buffer.from("%PDF-1.4"));
  assert.equal(pdf.status, 201);
  assert.deepEqual([pdf.data.name, pdf.data.size], ["발표.pdf", 8]);
  await put(m.id, "page.html", Buffer.from("<script>alert(1)</script>"));
  assert.equal((await put(m.id, "", Buffer.from("x"))).status, 400);
  assert.equal((await put("nope", "a.txt", Buffer.from("x"))).status, 404);
  const [got] = (await call("/messages")).data;
  assert.deepEqual(
    got.files.map((f) => f.name),
    ["발표.pdf", "page.html"],
  );
  assert.equal((await call("/workspace")).data.unread, 1);
});

test("PDF는 화면에서 열고, HTML 같은 건 내려받기로만 준다", async () => {
  const [m] = (await call("/messages")).data;
  const [pdf, html] = m.files;
  let r = await fetch(`${base}/files/${pdf.id}`);
  assert.equal(r.headers.get("content-type"), "application/pdf");
  assert.match(r.headers.get("content-disposition"), /^inline;/);
  assert.match(
    r.headers.get("content-disposition"),
    /filename\*=UTF-8''%EB%B0%9C%ED%91%9C\.pdf/,
  );
  assert.equal(await r.text(), "%PDF-1.4");
  r = await fetch(`${base}/files/${pdf.id}?download=1`);
  assert.match(r.headers.get("content-disposition"), /^attachment;/);
  r = await fetch(`${base}/files/${html.id}`);
  assert.equal(r.headers.get("content-type"), "application/octet-stream");
  assert.match(r.headers.get("content-disposition"), /^attachment;/);
  assert.equal((await fetch(`${base}/files/nope`)).status, 404);
  // 영상은 이어받기(Range)가 돼야 아이폰에서 재생된다.
  r = await fetch(`${base}/files/${pdf.id}`, {
    headers: { Range: "bytes=0-3" },
  });
  assert.equal(r.status, 206);
  assert.equal(await r.text(), "%PDF");
});

test("읽음 표시·알림·지우기", async () => {
  const [m] = (await call("/messages")).data;
  assert.ok(
    (await call(`/messages/${m.id}`, "PATCH", { read: true })).data.read_at,
  );
  assert.equal((await call("/workspace")).data.unread, 0);
  assert.equal(
    (await call(`/messages/${m.id}`, "PATCH", { read: false })).data.read_at,
    null,
  );

  assert.deepEqual((await call(`/messages/${m.id}/notify`, "POST")).data, {
    devices: 0,
    sent: 0,
    removed: 0,
  });
  db.prepare("INSERT INTO push_subscriptions VALUES(?,?,?,?)").run(
    "https://push.example/i",
    "p",
    "a",
    "",
  );
  const got = [];
  const r = await notifyMessage(
    m.id,
    async (msg, o) => (
      got.push({ ...msg, ttl: o.ttl }),
      { sent: 1, removed: 0 }
    ),
  );
  assert.equal(r.sent, 1);
  assert.deepEqual(
    [got[0].title, got[0].url, got[0].ttl],
    ["발표자료", "/#/inbox/" + m.id, 28 * 24 * 3600],
  );
  assert.match(got[0].body, /확인해 줘[\s\S]*📎 파일 2개/);
  db.prepare("DELETE FROM push_subscriptions").run();

  const paths = m.files.map((f) => join(temp, "files", f.id));
  assert.ok(paths.every((p) => existsSync(p)));
  assert.equal((await call(`/messages/${m.id}`, "DELETE")).status, 200);
  assert.ok(paths.every((p) => !existsSync(p)));
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM message_files").get().n,
    0,
  );
  assert.equal((await call(`/messages/${m.id}`, "DELETE")).status, 404);
});

test("크기를 넘으면 끊고 남기지 않는다", async () => {
  const { data: m } = await call("/messages", "POST", { title: "큰 파일" });
  await assert.rejects(
    addFile(
      m.id,
      "big.bin",
      Readable.from([Buffer.alloc(8), Buffer.alloc(8)]),
      10,
    ),
    (e) => e.status === 413,
  );
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM message_files").get().n,
    0,
  );
  const left = (await import("node:fs")).readdirSync(join(temp, "files"));
  assert.deepEqual(left, []);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(temp, { recursive: true, force: true });
});
