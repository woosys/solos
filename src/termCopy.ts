// 터미널 복사 화면. Claude Code·Codex는 화면 폭에서 직접 줄을 바꿔 써서(tmux가 이어 주지 못한다)
// 그대로 복사하면 문장이 끊긴다. 폭이 꽉 차 다음 낱말이 못 들어간 줄만 다음 줄과 잇는다.
// Claude Code는 빈칸에서만 줄을 바꾸고, Codex는 한글 낱말 가운데나 / - 뒤에서도 바꾼다.

const wide = (c: number) =>
  (c >= 0x1100 && c <= 0x115f) ||
  (c >= 0x2e80 && c <= 0xa4cf && c !== 0x303f) ||
  (c >= 0xac00 && c <= 0xd7a3) ||
  (c >= 0xf900 && c <= 0xfaff) ||
  (c >= 0xfe30 && c <= 0xfe4f) ||
  (c >= 0xff00 && c <= 0xff60) ||
  (c >= 0xffe0 && c <= 0xffe6) ||
  (c >= 0x1f300 && c <= 0x1faff) ||
  (c >= 0x20000 && c <= 0x3fffd);
// 화면에서 차지하는 칸 수(한글·이모지는 2칸).
export function cells(s: string) {
  let n = 0;
  for (const ch of s) n += wide(ch.codePointAt(0)!) ? 2 : 1;
  return n;
}

// 줄 앞 표시: 목록·글머리(●•)·도구 출력(⎿)·표 테두리·프롬프트·번호.
const MARK = /^(?:[-*+•●○◦▪■□✓✔✗✻⎿│├└┌╭╰>❯›$#]+|\d+[.)])(?:\s+|$)/;
const BOX = /[│┃├┤┌┐└┘╭╮╰╯─━┬┴┼]/;
const CJK =
  /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7a3\uf900-\ufaff]/;
const indent = (s: string) => s.length - s.trimStart().length;
// 이 줄의 글이 시작하는 칸. 이어지는 줄은 여기에 맞춰 들여 쓴다.
const textStart = (s: string) => {
  const i = indent(s);
  return i + (s.slice(i).match(MARK)?.[0].length || 0);
};

// prev 다음 줄 line이 폭(cols)에 밀려 넘어간 것인지.
function soft(prev: string, line: string, cols: number, want: number) {
  const next = line.trimStart();
  const word = next.split(/\s/)[0];
  const w = cells(prev);
  return (
    !!word &&
    want > 0 &&
    indent(line) === want &&
    w <= cols &&
    w + 1 + cells(word) > cols - 2 &&
    !MARK.test(next) &&
    !prev.endsWith("…") && // 잘라서 줄인 줄
    !BOX.test(prev.slice(-1)) &&
    !BOX.test(next[0])
  );
}
// 줄 끝까지 꽉 찬 긴 주소·경로가 잘린 것이면 띄우지 않고 붙인다.
function glued(prev: string, next: string, cols: number) {
  const word =
    (prev.match(/\S+$/)?.[0] || "") + (next.match(/^\S+/)?.[0] || "");
  return (
    cells(prev) >= cols - 1 &&
    /^[\x21-\x7e]+$/.test(word) &&
    (/[/:]/.test(word) || word.length >= 30)
  );
}

// Codex가 빈칸 없는 곳에서 바꾼 줄. 한글 사이는 줄이 꽉 찼을 때만(덜 찼으면 빈칸에서 바꾼 것).
function codexBreak(prev: string, next: string, cols: number) {
  const a = prev.slice(-1),
    b = next[0];
  if (/[/-]/.test(a) && /\S/.test(prev.slice(-2, -1)) && /\S/.test(b))
    return true;
  return CJK.test(a) && CJK.test(b) && cells(prev) >= cols - 1;
}

export function unwrap(text: string, cols: number, app?: string | null) {
  const out: string[] = [];
  let prev = "",
    want = -1;
  for (const line of text.split("\n")) {
    if (out.length && soft(prev, line, cols, want)) {
      const next = line.trimStart();
      const join =
        glued(prev, next, cols) ||
        (app === "codex" && codexBreak(prev, next, cols));
      out[out.length - 1] += (join ? "" : " ") + next;
    } else {
      out.push(line);
      want = textStart(line);
    }
    prev = line;
  }
  return out.join("\n");
}

// 꾹 누른 화면 줄이 들어 있는 마지막 줄.
export function findLine(lines: string[], row: string | null) {
  const s = row?.trim();
  if (!s) return -1;
  for (let i = lines.length - 1; i >= 0; i--)
    if (lines[i].includes(s)) return i;
  return -1;
}
