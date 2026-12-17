// 채팅 말풍선용 가벼운 마크다운. 글을 구조(AST)로만 바꾸고, 그리기는 React가 한다.
// HTML 문자열을 만들지 않으므로 <script> 같은 글은 그대로 글자로 보인다. 링크는 http·https·mailto만.

export type Inline =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "strong" | "em" | "del"; c: Inline[] }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "br" };
export type Align = "left" | "right" | "center" | null;
export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: number; c: Inline[] }
  | { t: "code"; lang: string; v: string }
  | {
      t: "list";
      ordered: boolean;
      start: number;
      items: { depth: number; c: Inline[] }[];
    }
  | { t: "quote"; c: Block[] }
  | { t: "table"; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { t: "hr" };

export function safeHref(url: string): string | null {
  const u = url.trim().replace(/^<|>$/g, "");
  if (!/^(https?:\/\/|mailto:)/i.test(u)) return null;
  try {
    const p = new URL(u);
    return ["http:", "https:", "mailto:"].includes(p.protocol) ? p.href : null;
  } catch {
    return null;
  }
}

const CODE = /(`+)([\s\S]*?[^`])\1(?!`)/y;
const STRONG = /(\*\*|__)(?=\S)([\s\S]*?\S)\1/y;
const DEL = /~~(?=\S)([\s\S]*?\S)~~/y;
const EM = /([*_])(?=[^\s*_])([^\n]*?[^\s*_])\1(?![*_\w])/y;
const LINK =
  /\[([^\]\n]{1,1000})\]\(\s*(<[^>\n]*>|[^)\s]{1,2000})(?:\s+"[^"\n]*")?\s*\)/y;
const AUTO = /https?:\/\/[^\s<>"'`]+/y;
const word = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c);

export function inline(s: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const push = (n: Inline) => {
    if (text) out.push({ t: "text", v: text });
    text = "";
    out.push(n);
  };
  const at = (re: RegExp, i: number) => {
    re.lastIndex = i;
    return re.exec(s);
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    let m: RegExpExecArray | null = null;
    if (ch === "\n") {
      push({ t: "br" });
      i++;
      continue;
    }
    if (ch === "`" && (m = at(CODE, i))) {
      let v = m[2];
      if (/^ .* $/.test(v) && v.trim()) v = v.slice(1, -1);
      push({ t: "code", v });
    } else if (
      (ch === "*" || ch === "_") &&
      !(ch === "_" && word(s[i - 1])) &&
      (m = at(STRONG, i))
    ) {
      push({ t: "strong", c: inline(m[2]) });
    } else if (ch === "~" && (m = at(DEL, i))) {
      push({ t: "del", c: inline(m[1]) });
    } else if (
      (ch === "*" || ch === "_") &&
      !word(s[i - 1]) &&
      (m = at(EM, i))
    ) {
      push({ t: "em", c: inline(m[2]) });
    } else if (ch === "[" && (m = at(LINK, i))) {
      const href = safeHref(m[2]);
      if (href) push({ t: "link", href, c: inline(m[1]) });
      else {
        // 로컬 경로 등 열 수 없는 링크는 이름만 보인다.
        const c = inline(m[1]);
        if (text) out.push({ t: "text", v: text });
        text = "";
        out.push(...c);
      }
    } else if (ch === "h" && !word(s[i - 1]) && (m = at(AUTO, i))) {
      // 끝에 붙은 문장부호·짝 없는 괄호는 링크에서 뺀다.
      let url = m[0].replace(/[.,;:!?。、]+$/, "");
      while (
        url.endsWith(")") &&
        (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length
      )
        url = url.slice(0, -1);
      const href = safeHref(url);
      if (href) {
        push({ t: "link", href, c: [{ t: "text", v: url }] });
        i += url.length;
        continue;
      }
      m = null;
    }
    if (m) i += m[0].length;
    else {
      text += ch;
      i++;
    }
  }
  if (text) out.push({ t: "text", v: text });
  return out;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const HEAD = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const ITEM = /^(\s*)([-*+•]|\d{1,9}[.)])\s+(.*)$/;
const SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const cells = (l: string) =>
  l
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
const tableStart = (lines: string[], i: number) =>
  lines[i].includes("|") &&
  i + 1 < lines.length &&
  SEP.test(lines[i + 1]) &&
  lines[i + 1].includes("-");
const starts = (lines: string[], i: number) => {
  const l = lines[i];
  return (
    FENCE.test(l) ||
    HEAD.test(l) ||
    HR.test(l) ||
    QUOTE.test(l) ||
    ITEM.test(l) ||
    tableStart(lines, i)
  );
};

export function parse(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    let m: RegExpMatchArray | null;
    if (!l.trim()) {
      i++;
    } else if ((m = l.match(FENCE))) {
      const mark = m[1];
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(mark); i++)
        body.push(lines[i]);
      i++; // 닫는 줄(없으면 끝까지)
      out.push({ t: "code", lang: m[2] || "", v: body.join("\n") });
    } else if ((m = l.match(HEAD))) {
      out.push({ t: "h", level: m[1].length, c: inline(m[2]) });
      i++;
    } else if (HR.test(l)) {
      out.push({ t: "hr" });
      i++;
    } else if (QUOTE.test(l)) {
      const body: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++)
        body.push(lines[i].replace(QUOTE, ""));
      out.push({ t: "quote", c: parse(body.join("\n")) });
    } else if (tableStart(lines, i)) {
      const head = cells(l);
      const align: Align[] = cells(lines[i + 1]).map((c) =>
        c.startsWith(":") && c.endsWith(":")
          ? "center"
          : c.endsWith(":")
            ? "right"
            : c.startsWith(":")
              ? "left"
              : null,
      );
      const rows: Inline[][][] = [];
      for (
        i += 2;
        i < lines.length && lines[i].trim() && lines[i].includes("|");
        i++
      )
        rows.push(cells(lines[i]).map(inline));
      out.push({ t: "table", align, head: head.map(inline), rows });
    } else if ((m = l.match(ITEM))) {
      const ordered = /\d/.test(m[2]);
      const items: { depth: number; c: string }[] = [];
      const base = m[1].length;
      while (i < lines.length) {
        const it = lines[i].match(ITEM);
        if (
          (it && /\d/.test(it[2]) === ordered) ||
          (it && it[1].length > base)
        ) {
          items.push({
            depth: Math.min(
              3,
              Math.floor(Math.max(0, it[1].length - base) / 2),
            ),
            c: it[3],
          });
          i++;
        } else if (lines[i].trim() && !starts(lines, i) && items.length) {
          items[items.length - 1].c += "\n" + lines[i].trim(); // 이어지는 줄
          i++;
        } else break;
      }
      out.push({
        t: "list",
        ordered,
        start: ordered ? parseInt(m[2], 10) || 1 : 1,
        items: items.map((x) => ({ depth: x.depth, c: inline(x.c) })),
      });
    } else {
      const body: string[] = [];
      for (
        ;
        i < lines.length &&
        lines[i].trim() &&
        (!body.length || !starts(lines, i));
        i++
      )
        body.push(lines[i]);
      out.push({ t: "p", c: inline(body.join("\n")) });
    }
  }
  return out;
}
