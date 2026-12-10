import { test } from "node:test";
import assert from "node:assert/strict";
import { cells, findLine, unwrap } from "../src/termCopy.ts";

// 폭 30칸 화면에 Claude Code가 직접 줄을 바꿔 쓴 모양.
const W = 30;

test("칸 수: 한글·이모지는 2칸", () => {
  assert.equal(cells("abc"), 3);
  assert.equal(cells("한글a"), 5);
  assert.equal(cells("● 😀"), 4);
});

test("폭이 꽉 차 넘어간 문장은 잇는다", () => {
  const screen = [
    "● 동기화는 켜져 있는데 지금은", // 29칸, 다음 낱말(멈춰)이 못 들어감
    "  멈춰 있어요. 이유를 확인하는", // 30칸
    "  중입니다.",
  ].join("\n");
  assert.equal(
    unwrap(screen, W),
    "● 동기화는 켜져 있는데 지금은 멈춰 있어요. 이유를 확인하는 중입니다.",
  );
  // 영어도 같다.
  assert.equal(
    unwrap("  The quick brown fox jumps\n  over the lazy dog.", W),
    "  The quick brown fox jumps over the lazy dog.",
  );
});

test("목록은 항목끼리 잇지 않고, 항목 안에서 넘어간 줄만 잇는다", () => {
  const screen = [
    "  - 브랜치: feature/first-work",
    "  - 마지막 커밋: 3f02695 Cal", // 다음 줄은 새 항목
    "  - 바뀐 파일이 하나도 없어서",
    "    깨끗해요.", // 앞 항목의 글 시작(4칸)에 맞춰 이어짐
  ].join("\n");
  assert.deepEqual(unwrap(screen, W).split("\n"), [
    "  - 브랜치: feature/first-work",
    "  - 마지막 커밋: 3f02695 Cal",
    "  - 바뀐 파일이 하나도 없어서 깨끗해요.",
  ]);
});

test("짧은 줄(코드)·표·셸 출력·문단 사이 빈 줄은 그대로 둔다", () => {
  const code = ["  const a = 1;", "  const b = 2;", "", "  끝."].join("\n");
  assert.equal(unwrap(code, W), code);
  const table = [
    "  │ 이름   │ 값          │",
    "  │ 길이   │ 30          │",
  ].join("\n");
  assert.equal(unwrap(table, W), table);
  const shell = ["drwxr-xr-x  2 user user 4096 a", "drwxr-xr-x  2 user"].join(
    "\n",
  );
  assert.equal(unwrap(shell, W), shell); // 들여쓰기 없는 줄은 잇지 않는다
});

test("줄 끝까지 꽉 차서 잘린 주소는 띄우지 않고 붙인다", () => {
  const screen = [
    "● 주소: https://example.com/a/",
    "  very/long/path 를 열어요",
  ].join("\n");
  assert.equal(cells(screen.split("\n")[0]), 30);
  assert.equal(
    unwrap(screen, W),
    "● 주소: https://example.com/a/very/long/path 를 열어요",
  );
});

test("화면 폭보다 긴 줄(tmux가 이미 이은 줄)은 더 잇지 않는다", () => {
  const long = "  " + "가".repeat(20); // 42칸
  assert.equal(unwrap(long + "\n  다음", W), long + "\n  다음");
});

test("…로 잘라 줄인 줄은 잇지 않는다", () => {
  const screen =
    "• Ran python3 results/2026110…\n  └ report prepared 13781 rows";
  assert.equal(unwrap(screen, W), screen);
});

test("Codex는 한글 낱말 가운데·/ 뒤에서도 줄을 바꿔, 그런 곳은 붙여 잇는다", () => {
  // 실제 Codex 화면(폭 53)에서 가져온 모양
  const screen = [
    "• 보고서 §20 (docs-archive/codex_reports/",
    "  eval_notes.md)에 추가했습니다. 기존 §1–19는 보존했",
    "  습니다.",
    "",
    "  수행 내용·정의·숫자만 기록했습니다. 삭제와 외부 게",
    "  시는 하지 않았습니다.",
    "  • 5개 장면 통합 CSV",
    "    (results/20260101_benchmark_evaluation/analysis/",
    "    eval_batch_summary.csv) 저장",
  ].join("\n");
  assert.deepEqual(unwrap(screen, 53, "codex").split("\n"), [
    "• 보고서 §20 (docs-archive/codex_reports/eval_notes.md)에 추가했습니다. 기존 §1–19는 보존했습니다.",
    "",
    "  수행 내용·정의·숫자만 기록했습니다. 삭제와 외부 게시는 하지 않았습니다.",
    "  • 5개 장면 통합 CSV (results/20260101_benchmark_evaluation/analysis/eval_batch_summary.csv) 저장",
  ]);
  // 한글 사이라도 줄이 덜 찼으면 빈칸에서 바꾼 것이다.
  const loose = "• " + "가나 ".repeat(10) + "다라\n  마바"; // 56칸, 폭 60에서 2칸 넘게 남음
  assert.match(unwrap(loose, 60, "codex"), /다라 마바/);
  // Claude Code는 빈칸에서만 줄을 바꾸므로 한글 사이에도 빈칸을 넣는다.
  assert.match(unwrap(screen, 53, "claude"), /외부 게 시는/);
});

test("꾹 누른 화면 줄이 들어 있는 마지막 줄을 찾는다", () => {
  const lines = ["● 첫 답 멈춰 있어요", "", "● 둘째 답 멈춰 있어요. 끝"];
  assert.equal(findLine(lines, "  멈춰 있어요"), 2);
  assert.equal(findLine(lines, "첫 답"), 0);
  assert.equal(findLine(lines, "없는 글"), -1);
  assert.equal(findLine(lines, null), -1);
  assert.equal(findLine(lines, "   "), -1);
});
