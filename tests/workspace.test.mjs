import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import http from "node:http";
const temp = mkdtempSync(join(tmpdir(), "solos-test-"));
process.env.SOLOS_DATA_DIR = temp;
const appsRoot = join(temp, "applications"),
  apps = join(appsRoot, "2026");
mkdirSync(join(apps, "가회사/개발_신입_마감20261101"), { recursive: true });
writeFileSync(
  join(apps, "README.md"),
  `# 2026 지원 현황

| 기업 | 직무 | 마감 | 상태 |
|---|---|---|---|
| [가회사](가회사/개발_신입_마감20261101/README.md) | 개발 | 11-01 | 서류제출 (10/30) |
| 나회사 | 연구 | 10-01 | 서류 불합격 (10/20) |
| [다회사](../../../../../밖/README.md) | 밖 | 상시 | 제출 |

## 폴더 규칙
| 기업 | 아님 |
`,
);
writeFileSync(
  join(apps, "가회사/개발_신입_마감20261101/README.md"),
  "# 가회사\n\n- 상태: 서류제출\n- 다음 할 일: [결과](x.md) 확인\n",
);
delete process.env.SOLOS_APPLICATIONS_DIR;
const { app } = await import("../server/index.mjs");
const { db, bootstrap, purgeTrash } = await import("../server/db.mjs");
bootstrap();
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const base = "http://127.0.0.1:" + server.address().port;
async function call(path, method = "GET", body, headers = {}) {
  const r = await fetch(base + "/api" + path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json() };
}
test("빈 DB로 시작하고 예시 항목을 만들지 않는다", async () => {
  const { data } = await call("/workspace");
  assert.deepEqual(Object.keys(data).sort(), [
    "areas",
    "notes",
    "projects",
    "tasks",
    "trash",
    "unread",
  ]);
  assert.deepEqual(
    data.areas.map((a) => a.name),
    ["커리어", "연구", "학교", "공부", "프로젝트", "돈", "외모/건강", "생활"],
  );
  assert.equal(data.projects.length, 0);
  assert.equal(data.tasks.length, 0);
});
test("잘못된 일정과 프로젝트를 거절하고 UTC와 마감일을 별도 보관한다", async () => {
  assert.equal(
    (
      await call("/tasks", "POST", {
        title: "잘못된 일정",
        start_at: "2026-09-15T12:00:00Z",
        end_at: "2026-09-15T11:00:00Z",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call("/tasks", "POST", {
        title: "잘못된 날짜",
        due_date: "2026-02-30",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call("/tasks", "POST", {
        title: "없는 프로젝트",
        project_id: "missing",
      })
    ).status,
    400,
  );
  const r = await call("/tasks", "POST", {
    title: "시간대 검증",
    due_date: "2026-09-18",
    start_at: "2026-09-17T10:00:00+09:00",
    end_at: "2026-09-17T11:00:00+09:00",
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.start_at, "2026-09-17T01:00:00.000Z");
  assert.equal(r.data.due_date, "2026-09-18");
});
test("외부 Origin 요청과 인증 없는 외부 호스트를 차단한다", async () => {
  assert.equal(
    (
      await call(
        "/tasks",
        "POST",
        { title: "외부 요청" },
        { Origin: "https://evil.example" },
      )
    ).status,
    403,
  );
  const external = await new Promise((resolve) => {
    http.get(
      base + "/api/workspace",
      { headers: { Host: "not-local.example" } },
      (r) => {
        r.resume();
        resolve(r.statusCode);
      },
    );
  });
  assert.equal(external, 403);
  assert.equal(
    (
      await call("/workspace", "GET", undefined, {
        "X-Forwarded-For": "100.64.0.2",
      })
    ).status,
    403,
  );
});
test("동시 편집의 오래된 저장을 감지한다", async () => {
  const created = await call("/tasks", "POST", { title: "동시 수정" });
  const id = created.data.id;
  await new Promise((r) => setTimeout(r, 5));
  await call("/tasks/" + id, "PATCH", { title: "새 제목" });
  assert.equal(
    (
      await call("/tasks/" + id, "PATCH", {
        title: "오래된 제목",
        _updated_at: created.data.updated_at,
      })
    ).status,
    409,
  );
});
test("다운로드한 SQLite 백업을 다른 위치에서 정상 복원할 수 있다", async () => {
  const r = await fetch(base + "/api/backup");
  assert.equal(r.status, 200);
  const p = join(temp, "restored.sqlite");
  writeFileSync(p, Buffer.from(await r.arrayBuffer()));
  const restored = new DatabaseSync(p, { readOnly: true });
  assert.equal(
    restored.prepare("pragma integrity_check").get().integrity_check,
    "ok",
  );
  assert.equal(
    restored.prepare("select count(*) as n from tasks").get().n,
    db.prepare("select count(*) as n from tasks").get().n,
  );
  restored.close();
});
test("카테고리·종류·신경 쓸 것·링크를 저장하고 잘못된 값은 거절한다", async () => {
  const r = await call("/tasks", "POST", {
    title: "대출 만기 확인",
    area_id: "money",
    kind: "watch",
    next_check: "2026-12-01",
    links: ["~/notes/finance/loan.md"],
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.area_id, "money");
  assert.equal(r.data.kind, "watch");
  assert.equal(r.data.next_check, "2026-12-01");
  assert.deepEqual(r.data.links, ["~/notes/finance/loan.md"]);
  const kept = await call("/tasks/" + r.data.id, "PATCH", {
    title: "대출 만기",
  });
  assert.deepEqual(kept.data.links, r.data.links);
  for (const bad of [
    { title: "x", area_id: "missing" },
    { title: "x", kind: "habit" },
    { title: "x", links: "not-array" },
    { title: "x", next_check: "2026-13-01" },
    { title: "x", kind: "event" },
    { title: "x", start_date: "2026-11-10", end_date: "2026-11-09" },
    {
      title: "x",
      start_date: "2026-11-10",
      start_at: "2026-11-10T01:00:00Z",
    },
  ])
    assert.equal((await call("/tasks", "POST", bad)).status, 400, bad);
});
test("종일 일정은 시작·끝 날짜로, 프로젝트의 카테고리를 물려받는다", async () => {
  const p = await call("/projects", "POST", {
    name: "Demo",
    area_id: "career",
  });
  assert.equal(p.data.area_id, "career");
  const r = await call("/tasks", "POST", {
    title: "해커톤 접수",
    kind: "event",
    project_id: p.data.id,
    start_date: "2026-11-12",
    end_date: "2026-12-11",
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.area_id, "career");
  assert.equal(r.data.end_date, "2026-12-11");
});
test("지우면 휴지통으로 가고, 복원·영구 삭제·30일 정리가 된다", async () => {
  const a = (await call("/tasks", "POST", { title: "휴지통 A" })).data;
  const b = (await call("/tasks", "POST", { title: "휴지통 B" })).data;
  assert.equal((await call("/tasks/" + a.id, "DELETE")).data.purged, false);
  let w = (await call("/workspace")).data;
  assert.ok(!w.tasks.some((t) => t.id === a.id));
  assert.ok(w.trash.some((t) => t.id === a.id));
  assert.equal(
    (await call("/tasks/" + a.id, "PATCH", { title: "수정" })).status,
    409,
  );
  assert.equal((await call("/tasks/" + a.id + "/restore", "POST")).status, 200);
  w = (await call("/workspace")).data;
  assert.ok(w.tasks.some((t) => t.id === a.id));
  await call("/tasks/" + a.id, "DELETE");
  assert.equal((await call("/tasks/" + a.id, "DELETE")).data.purged, true);
  assert.equal((await call("/tasks/" + a.id, "DELETE")).status, 404);
  await call("/tasks/" + b.id, "DELETE");
  assert.equal(purgeTrash(Date.now() + 29 * 86400000), 0);
  assert.equal(purgeTrash(Date.now() + 31 * 86400000), 1);
});
test("지원 현황은 SOLOS_APPLICATIONS_DIR이 설정됐을 때만 읽기 전용으로 활성화된다", async () => {
  const infoOff = (await call("/info")).data;
  assert.equal(infoOff.dataDir, temp);
  assert.equal(infoOff.dbPath, join(temp, "workspace.sqlite"));
  assert.equal(infoOff.features.applications, false);
  assert.deepEqual((await call("/applications")).data, {
    enabled: false,
    years: [],
  });

  process.env.SOLOS_APPLICATIONS_DIR = appsRoot;
  try {
    const infoOn = (await call("/info")).data;
    assert.equal(infoOn.features.applications, true);
    const { data } = await call("/applications");
    assert.equal(data.enabled, true);
    assert.equal(data.years.length, 1);
    const [a, b, c] = data.years[0].rows;
    assert.equal(data.years[0].rows.length, 3);
    assert.deepEqual(
      { ...a },
      {
        company: "가회사",
        role: "개발",
        deadline: "11-01",
        status: "서류제출 (10/30)",
        ended: false,
        next: "결과 확인",
        path: "2026/가회사/개발_신입_마감20261101",
      },
    );
    assert.equal(b.ended, true);
    assert.equal(b.next, null);
    assert.equal(c.next, null);
  } finally {
    delete process.env.SOLOS_APPLICATIONS_DIR;
  }
});
test("카테고리를 추가·수정·순서 변경·삭제할 수 있고, 삭제 시 연결 항목은 분류 안 됨으로 옮긴다", async () => {
  const created = await call("/areas", "POST", {
    name: "취미",
    color: "#33B679",
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.name, "취미");
  assert.equal(created.data.color, "#33B679");
  assert.equal(created.data.gcal_color_id, "2");

  // 중복 이름 및 예약어 id 거절
  assert.equal(
    (await call("/areas", "POST", { name: "취미" })).status,
    409,
  );
  assert.equal(
    (await call("/areas", "POST", { id: "none", name: "없음" })).status,
    400,
  );

  // 수정
  const updated = await call(`/areas/${created.data.id}`, "PATCH", {
    name: "독서",
    color: "#D50000",
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.name, "독서");
  assert.equal(updated.data.gcal_color_id, "11");

  // 순서 변경 (방금 만든 카테고리를 맨 앞으로)
  const beforeIds = (await call("/workspace")).data.areas.map((a) => a.id);
  const reorderedIds = [
    created.data.id,
    ...beforeIds.filter((id) => id !== created.data.id),
  ];
  const reordered = await call("/areas/reorder", "POST", { ids: reorderedIds });
  assert.equal(reordered.status, 200);
  assert.equal(reordered.data[0].id, created.data.id);

  // 연결된 프로젝트·할 일을 만든 뒤 카테고리 삭제 → 항목은 남고 area_id만 null
  const proj = (
    await call("/projects", "POST", { name: "책읽기", area_id: created.data.id })
  ).data;
  const item = (
    await call("/tasks", "POST", {
      title: "에세이 읽기",
      area_id: created.data.id,
      project_id: proj.id,
    })
  ).data;
  assert.equal((await call(`/areas/${created.data.id}`, "DELETE")).status, 200);
  const w = (await call("/workspace")).data;
  assert.ok(!w.areas.some((a) => a.id === created.data.id));
  assert.equal(w.tasks.find((t) => t.id === item.id).area_id, null);
  assert.equal(w.projects.find((p) => p.id === proj.id).area_id, null);
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  rmSync(temp, { recursive: true, force: true });
});
