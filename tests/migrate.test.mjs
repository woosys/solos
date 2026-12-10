import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temp = mkdtempSync(join(tmpdir(), "solos-migrate-"));
process.env.SOLOS_DATA_DIR = temp;
const { db, loadInitialAreas } = await import("../server/db.mjs");

test("새 DB는 최신 스키마(v1)와 기본 카테고리 8개로 깨끗하게 초기화된다", () => {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => r.name);
  assert.deepEqual(tables, [
    "areas",
    "gcal_links",
    "message_files",
    "messages",
    "meta",
    "notes",
    "projects",
    "push_subscriptions",
    "sqlite_sequence",
    "sync_log",
    "tasks",
  ]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM areas").get().n, 8);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 1);
  assert.deepEqual(
    {
      ...db
        .prepare("SELECT color,gcal_color_id FROM areas WHERE id=?")
        .get("career"),
    },
    { color: "#F4511E", gcal_color_id: "6" },
  );
});

test("SOLOS_AREAS JSON 문자열·파일로 커스텀 카테고리를 파싱하고 잘못된 값은 거절한다", () => {
  const fromJson = loadInitialAreas(
    JSON.stringify([
      { id: "work", name: "업무", color: "#F4511E", gcal_color_id: "6" },
      ["personal", "개인", "#039BE5", "7"],
    ]),
  );
  assert.deepEqual(fromJson, [
    ["work", "업무", "#F4511E", "6"],
    ["personal", "개인", "#039BE5", "7"],
  ]);

  const file = join(temp, "areas.json");
  writeFileSync(file, JSON.stringify([["dev", "개발", "invalid", "99"]]));
  assert.deepEqual(loadInitialAreas(file), [["dev", "개발", "#9a9a90", null]]);

  for (const bad of [
    "[]",
    JSON.stringify([{ id: "bad id", name: "x" }]),
    JSON.stringify([
      ["a", "중복"],
      ["b", "중복"],
    ]),
  ]) {
    assert.throws(() => loadInitialAreas(bad));
  }

  // SOLOS_LANG=en 초기 기본 카테고리
  const enAreas = loadInitialAreas(undefined, "en");
  assert.equal(enAreas.length, 8);
  assert.equal(enAreas[0][1], "Career");
  assert.equal(enAreas[4][1], "Projects");
});

after(() => {
  db.close();
  rmSync(temp, { recursive: true, force: true });
});
