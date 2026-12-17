import test from "node:test";
import assert from "node:assert/strict";
import {
  groupCounts,
  groupMatches,
  groupSessions,
  parentOf,
} from "../src/termGroup.ts";

test("parentOf: 팀원(-claude/-codex/-gemini 및 변형)만 부모가 있을 때 묶인다", () => {
  const names = new Set([
    "solos",
    "solos-claude",
    "solos-codex",
    "solos-docs",
    "backend_api",
    "backend_api-codex-fast",
    "ml-pipeline",
    "ml-pipeline-gemini",
    "notes-3",
    "orphan-claude",
  ]);
  assert.equal(parentOf("solos-claude", names), "solos");
  assert.equal(parentOf("solos-codex", names), "solos");
  assert.equal(parentOf("backend_api-codex-fast", names), "backend_api");
  assert.equal(parentOf("ml-pipeline-gemini", names), "ml-pipeline");
  assert.equal(parentOf("solos-docs", names), null);
  assert.equal(parentOf("notes-3", names), null);
  assert.equal(parentOf("orphan-claude", names), null);
});

test("groupSessions: 메인 순서를 유지하며 하위 팀원 상태 집계를 붙인다", () => {
  const list = [
    { name: "webapp", state: "waiting" },
    { name: "solos-claude", state: "busy" },
    { name: "solos", state: "idle" },
    { name: "webapp-codex", state: "waiting" },
    { name: "solos-docs", state: "idle" },
  ];
  const groups = groupSessions(list);
  assert.deepEqual(
    groups.map((g) => g.main.name),
    ["webapp", "solos", "solos-docs"],
  );
  assert.deepEqual(
    groups[0].children.map((c) => c.name),
    ["webapp-codex"],
  );
  assert.equal(groups[0].childWaiting, 1);
  assert.equal(groups[1].childBusy, 1);
  assert.equal(groups[2].children.length, 0);
});

test("groupMatches & groupCounts: 작업 중·답 대기 필터는 하위 팀원만 해당돼도 메인 그룹을 포함한다", () => {
  const groups = groupSessions([
    { name: "solos", state: "idle" },
    { name: "solos-claude", state: "busy" },
    { name: "api", state: "waiting" },
    { name: "api-codex", state: "idle" },
    { name: "notes-3", state: "idle" },
  ]);
  assert.equal(groupMatches(groups[0], "busy"), true);
  assert.equal(groupMatches(groups[0], "idle"), true);
  assert.equal(groupMatches(groups[0], "waiting"), false);
  assert.deepEqual(groupCounts(groups), {
    all: 3,
    waiting: 1,
    busy: 1,
    idle: 2,
  });
});
