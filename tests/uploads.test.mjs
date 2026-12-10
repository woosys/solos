import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
const temp = mkdtempSync(join(tmpdir(), "solos-uploads-"));
process.env.SOLOS_DATA_DIR = temp;
const { app } = await import("../server/index.mjs");
const { db } = await import("../server/db.mjs");
const { saveUpload, safeName, uploadsDir } =
  await import("../server/uploads.mjs");
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = "http://127.0.0.1:" + server.address().port + "/api";
const put = (name, body, type = "application/octet-stream") =>
  fetch(`${base}/uploads?name=${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { "Content-Type": type },
    body,
  }).then(async (r) => ({ status: r.status, data: await r.json() }));

test("이름을 셸에서 쓸 수 있게 고치고, uploads 폴더 안에만 둔다", async () => {
  assert.equal(safeName("../../etc/my photo (1).jpg"), "my_photo__1_.jpg");
  assert.equal(safeName("-rf.txt"), "rf.txt");
  assert.equal(safeName("$(rm -rf ~).sh"), "__rm_-rf___.sh");
  assert.equal(safeName("사진.jpg".normalize("NFD")), "사진.jpg");
  assert.equal(safeName(""), "file");
  const a = await put("../../etc/my photo.jpg", Buffer.from("jpg"));
  assert.equal(a.status, 201);
  assert.match(a.data.name, /^\d{8}-\d{6}-my_photo\.jpg$/);
  assert.equal(dirname(a.data.path), uploadsDir);
  assert.equal(a.data.size, 3);
  // 같은 초에 같은 이름이면 -2를 붙인다.
  const sameSec = new Date("2026-11-01T12:00:00Z");
  await saveUpload("dup.jpg", Readable.from([Buffer.from("1")]), undefined, sameSec);
  const dup = await saveUpload("dup.jpg", Readable.from([Buffer.from("2")]), undefined, sameSec);
  assert.match(dup.name, /-dup-2\.jpg$/);
  rmSync(dup.path);
  rmSync(dup.path.replace("-2.jpg", ".jpg"));
  const b = await put("../../etc/my photo.jpg", Buffer.from("jpg2"));
  assert.equal(b.status, 201);
  assert.notEqual(b.data.name, a.data.name);
  // JSON으로 보내면 본문이 앞에서 읽혀 버리니 거절한다.
  assert.equal(
    (await put("x.json", '{"a":1}', "application/json")).status,
    400,
  );
});

test("목록·열기·지우기. 폴더 밖 파일은 못 건드린다", async () => {
  const list = (await (await fetch(base + "/uploads")).json()).map(
    (f) => f.name,
  );
  assert.equal(list.length, 2);
  const html = await put("page.html", Buffer.from("<script>1</script>"));
  let r = await fetch(`${base}/uploads/${encodeURIComponent(list[0])}`);
  assert.equal(r.headers.get("content-type"), "image/jpeg");
  assert.match(r.headers.get("content-disposition"), /^inline;/);
  r = await fetch(`${base}/uploads/${encodeURIComponent(html.data.name)}`);
  assert.equal(r.headers.get("content-type"), "application/octet-stream");
  assert.match(r.headers.get("content-disposition"), /^attachment;/);
  for (const bad of [
    "..%2Fworkspace.sqlite",
    "..%2F..%2Fworkspace.sqlite",
    "nope.jpg",
  ]) {
    assert.equal((await fetch(`${base}/uploads/${bad}`)).status, 404, bad);
    assert.equal(
      (await fetch(`${base}/uploads/${bad}`, { method: "DELETE" })).status,
      404,
      bad,
    );
  }
  assert.ok(existsSync(join(temp, "workspace.sqlite")));
  const del = await fetch(
    `${base}/uploads/${encodeURIComponent(html.data.name)}`,
    { method: "DELETE" },
  );
  assert.equal(del.status, 200);
  assert.ok(!existsSync(html.data.path));
});

test("크기를 넘으면 끊고 남기지 않는다", async () => {
  const before = readdirSync(uploadsDir).length;
  await assert.rejects(
    saveUpload(
      "big.bin",
      Readable.from([Buffer.alloc(8), Buffer.alloc(8)]),
      10,
    ),
    (e) => e.status === 413,
  );
  assert.equal(readdirSync(uploadsDir).length, before);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(temp, { recursive: true, force: true });
});
