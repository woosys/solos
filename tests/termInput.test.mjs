import { test } from "node:test";
import assert from "node:assert/strict";
import { isHangul, typed } from "../src/termInput.ts";

test("아이폰 한글 조합(앞 글자 고치기)을 지우기+새 글자로 바꾼다", () => {
  const Z = "​";
  // ㅇ → 오 → 온 → 오나(받침이 다음 글자로 넘어감)
  const steps = [Z, Z + "ㅇ", Z + "오", Z + "온", Z + "오나"];
  const sent = steps.slice(1).map((v, i) => typed(steps[i], v));
  assert.deepEqual(sent, ["ㅇ", "\x7f오", "\x7f온", "\x7f오나"]);
  // 터미널에 실제로 남는 글자: 지우기를 적용해 보면 "오나"
  let screen = "";
  for (const d of sent)
    for (const c of d) screen = c === "\x7f" ? screen.slice(0, -1) : screen + c;
  assert.equal(screen, "오나");
  assert.equal(typed(Z + "각", Z + "가"), "\x7f가"); // 지우기가 받침만 지울 때
  assert.equal(typed(Z, ""), "\x7f"); // 빈 칸에서 지우기
  assert.equal(typed(Z, Z + "ls -al"), "ls -al");
  assert.equal(typed(Z, Z + "a\nb"), "a\rb");
  assert.equal(typed(Z + "😀", Z), "\x7f"); // 이모지는 한 글자
  assert.ok(
    isHangul("ㅇ") && isHangul("가") && !isHangul("a") && !isHangul(" "),
  );
});
