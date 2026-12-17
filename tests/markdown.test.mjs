import { test } from "node:test";
import assert from "node:assert/strict";
import { inline, parse, safeHref } from "../src/markdown.ts";

const text = (nodes) =>
  nodes
    .map((n) =>
      n.t === "text" || n.t === "code"
        ? n.v
        : n.t === "br"
          ? "\n"
          : n.c
            ? text(n.c)
            : "",
    )
    .join("");

test("링크는 http·https·mailto만. javascript:·data:·로컬 경로는 글자로 남는다", () => {
  assert.equal(
    safeHref("https://example.com/a?b=1"),
    "https://example.com/a?b=1",
  );
  assert.equal(safeHref("mailto:a@b.c"), "mailto:a@b.c");
  for (const bad of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:x",
    "data:text/html,<script>",
    "/home/user/x.md",
    "vbscript:x",
    "//evil.com",
  ])
    assert.equal(safeHref(bad), null, bad);
  const a = inline(
    "[눌러](javascript:alert(1)) [보고서](/home/user/r.md) [사이트](https://ok.example)",
  );
  assert.deepEqual(
    a.filter((n) => n.t === "link").map((n) => n.href),
    ["https://ok.example/"],
  );
  assert.match(text(a), /^눌러\)? 보고서 사이트$/);
});

test("HTML처럼 보이는 글은 그냥 글자다(구조에 HTML이 끼지 않는다)", () => {
  const b = parse(
    '<img src=x onerror="alert(1)"> **<script>alert(1)</script>**',
  );
  assert.equal(b.length, 1);
  assert.equal(b[0].t, "p");
  assert.equal(
    text(b[0].c),
    '<img src=x onerror="alert(1)"> <script>alert(1)</script>',
  );
  assert.equal(b[0].c[1].t, "strong");
});

test("인라인: 코드 안은 그대로, 굵게·기울임·취소선·자동 링크", () => {
  const n = inline(
    "`a **b** c` **굵게**는 *기울임* ~~취소~~ https://x.example/p). snake_case_name 2 * 3 * 4",
  );
  assert.deepEqual(n[0], { t: "code", v: "a **b** c" });
  assert.equal(
    n.find((x) => x.t === "strong") && text([n.find((x) => x.t === "strong")]),
    "굵게",
  );
  assert.equal(text([n.find((x) => x.t === "em")]), "기울임");
  assert.equal(text([n.find((x) => x.t === "del")]), "취소");
  assert.equal(n.find((x) => x.t === "link").href, "https://x.example/p");
  assert.ok(text(n).endsWith("). snake_case_name 2 * 3 * 4")); // 밑줄·곱셈은 강조가 아니다
});

test("블록: 제목·코드 블록·목록(중첩·번호)·인용·표·구분선·줄바꿈", () => {
  const b = parse(
    [
      "## 결과",
      "첫 줄",
      "둘째 줄",
      "",
      "```js",
      "const a = '**x**';",
      "",
      "  들여쓰기",
      "```",
      "- 하나",
      "  - 하위",
      "- 둘",
      "3. 셋",
      "4. 넷",
      "> 인용 **굵게**",
      "",
      "| 이름 | 수 |",
      "|:---|---:|",
      "| a | 1 |",
      "| b \\| c | 2 |",
      "---",
      "끝",
    ].join("\n"),
  );
  assert.deepEqual(
    b.map((x) => x.t),
    ["h", "p", "code", "list", "list", "quote", "table", "hr", "p"],
  );
  assert.equal(b[0].level, 2);
  assert.deepEqual(
    b[1].c.map((n) => n.t),
    ["text", "br", "text"],
  );
  assert.deepEqual(b[2], {
    t: "code",
    lang: "js",
    v: "const a = '**x**';\n\n  들여쓰기",
  });
  assert.deepEqual(
    b[3].items.map((i) => [i.depth, text(i.c)]),
    [
      [0, "하나"],
      [1, "하위"],
      [0, "둘"],
    ],
  );
  assert.equal(b[4].ordered, true);
  assert.equal(b[4].start, 3);
  assert.equal(b[5].c[0].c[1].t, "strong");
  assert.deepEqual(b[6].align, ["left", "right"]);
  assert.deepEqual(
    b[6].rows.map((r) => r.map(text)),
    [
      ["a", "1"],
      ["b | c", "2"],
    ],
  );
});

test("닫히지 않은 코드 블록·빈 글·아주 긴 글도 멈추지 않는다", () => {
  assert.deepEqual(parse(""), []);
  assert.equal(parse("```\n열린 채로 끝").at(-1).t, "code");
  const long = (
    "가나다 **굵게** `코드` [링크](https://a.b) " +
    "*".repeat(50) +
    "\n"
  ).repeat(2000);
  const t0 = performance.now();
  parse(long);
  assert.ok(performance.now() - t0 < 2000);
});
