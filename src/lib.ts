import type { Item, Kind } from "./types";

export async function api(path: string, method = "GET", body?: unknown) {
  const r = await fetch("/api" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "요청을 완료하지 못했습니다.");
  return data;
}

// 날짜는 로컬 기준 "YYYY-MM-DD" 문자열로 다룬다.
export const dateKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const keyDate = (k: string) => new Date(k + "T00:00:00");
export const addDays = (k: string, n: number) => {
  const d = keyDate(k);
  d.setDate(d.getDate() + n);
  return dateKey(d);
};
export const daysBetween = (a: string, b: string) =>
  Math.round((keyDate(b).getTime() - keyDate(a).getTime()) / 86400000);
const WEEK = "일월화수목금토";
export const md = (k: string) => {
  const d = keyDate(k);
  return `${d.getMonth() + 1}/${d.getDate()} (${WEEK[d.getDay()]})`;
};
export const longDate = (k: string) => {
  const d = keyDate(k);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`;
};
export const hm = (iso: string) =>
  new Date(iso).toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const localKey = (iso: string) => dateKey(new Date(iso));

export const KINDS: { id: Kind; name: string }[] = [
  { id: "task", name: "할 일" },
  { id: "event", name: "일정" },
  { id: "watch", name: "신경 쓸 것" },
  { id: "someday", name: "언젠가" },
];

// 일정이 걸쳐 있는 날짜 범위 [시작, 끝] (끝 포함).
export function span(t: Item): [string, string] | null {
  if (t.kind !== "event") return null;
  if (t.start_date) return [t.start_date, t.end_date || t.start_date];
  if (!t.start_at) return null;
  const s = localKey(t.start_at);
  const e = t.end_at ? dateKey(new Date(new Date(t.end_at).getTime() - 1)) : s;
  return [s, e < s ? s : e];
}
export function occursOn(t: Item, k: string) {
  if (t.kind === "event") {
    const r = span(t);
    return !!r && r[0] <= k && k <= r[1];
  }
  if (t.kind === "task")
    return t.due_date === k || (!!t.start_at && localKey(t.start_at) === k);
  return false;
}
// [from, to] 안에서 처음 걸리는 날.
export function firstIn(t: Item, from: string, to: string): string | null {
  if (t.kind === "event") {
    const r = span(t);
    if (!r || r[1] < from || r[0] > to) return null;
    return r[0] < from ? from : r[0];
  }
  if (t.kind === "task") {
    const c = [t.due_date, t.start_at && localKey(t.start_at)]
      .filter((x): x is string => !!x && from <= x && x <= to)
      .sort();
    return c[0] || null;
  }
  return null;
}
export const isOpen = (t: Item) => t.status !== "done";
export const isOverdue = (t: Item, today: string) =>
  t.kind === "task" && isOpen(t) && !!t.due_date && t.due_date < today;
export const isPastEvent = (t: Item, today: string) => {
  const r = span(t);
  return !!r && r[1] < today;
};
export function sortKey(t: Item) {
  if (t.kind === "event") return span(t)?.[0] || "9999";
  if (t.kind === "watch") return t.next_check || "9999";
  return t.due_date || (t.start_at && localKey(t.start_at)) || "9999";
}
const P = { high: 0, normal: 1, low: 2 };
export const byDate = (a: Item, b: Item) =>
  sortKey(a).localeCompare(sortKey(b)) ||
  (a.start_at || "").localeCompare(b.start_at || "") ||
  P[a.priority] - P[b.priority] ||
  b.created_at.localeCompare(a.created_at);

function rel(k: string, today: string) {
  const n = daysBetween(today, k);
  return n === 0 ? "오늘" : n === 1 ? "내일" : n === -1 ? "어제" : md(k);
}
// 목록 한 줄에 보여줄 날짜 설명.
export function when(
  t: Item,
  today: string,
): { text: string; tone?: string } | null {
  if (t.kind === "task") {
    if (t.due_date) {
      const n = daysBetween(today, t.due_date);
      if (isOpen(t) && n < 0) return { text: `${-n}일 지남`, tone: "late" };
      return {
        text: `${rel(t.due_date, today)} 마감`,
        tone: isOpen(t) && n <= 2 ? "soon" : undefined,
      };
    }
    if (t.start_at)
      return { text: `${rel(localKey(t.start_at), today)} ${hm(t.start_at)}` };
    return null;
  }
  if (t.kind === "event") {
    if (t.start_date)
      return {
        text:
          t.end_date && t.end_date !== t.start_date
            ? `${rel(t.start_date, today)} ~ ${rel(t.end_date, today)}`
            : rel(t.start_date, today),
      };
    if (t.start_at)
      return {
        text: `${rel(localKey(t.start_at), today)} ${hm(t.start_at)}${t.end_at ? "–" + hm(t.end_at) : ""}`,
      };
    return null;
  }
  if (t.kind === "watch" && t.next_check)
    return t.next_check <= today
      ? { text: "확인할 때 됨", tone: "soon" }
      : { text: `${rel(t.next_check, today)} 확인` };
  return null;
}

export type TodaySection = {
  id: "overdue" | "today" | "week" | "deadlines" | "watch" | "unsorted";
  title: string;
  icon: string;
  items: Item[];
};
// 오늘 화면의 섹션. 웹과 CLI가 같이 쓴다.
export function todaySections(tasks: Item[], today: string): TodaySection[] {
  const live = tasks.filter((t) => t.kind === "event" || isOpen(t));
  const tomorrow = addDays(today, 1),
    weekEnd = addDays(today, 6);
  const first = (t: Item) => firstIn(t, tomorrow, weekEnd)!;
  return [
    {
      id: "overdue",
      title: "밀린 것",
      icon: "⚠",
      items: live.filter((t) => isOverdue(t, today)).sort(byDate),
    },
    {
      id: "today",
      title: "오늘",
      icon: "📌",
      items: live.filter((t) => occursOn(t, today)).sort(byDate),
    },
    {
      id: "week",
      title: "이번 주",
      icon: "📆",
      items: live
        .filter((t) => !occursOn(t, today) && firstIn(t, tomorrow, weekEnd))
        .sort((a, b) => first(a).localeCompare(first(b)) || byDate(a, b)),
    },
    {
      id: "deadlines",
      title: "다가오는 마감 (2주)",
      icon: "🔔",
      items: live
        .filter(
          (t) =>
            t.kind === "task" &&
            !!t.due_date &&
            t.due_date > weekEnd &&
            t.due_date <= addDays(today, 14),
        )
        .sort(byDate),
    },
    {
      id: "watch",
      title: "확인할 때 된 것",
      icon: "👀",
      items: live
        .filter(
          (t) => t.kind === "watch" && !!t.next_check && t.next_check <= today,
        )
        .sort(byDate),
    },
    {
      id: "unsorted",
      title: "분류 안 됨",
      icon: "❔",
      items: live
        .filter(
          (t) => !t.area_id && t.kind !== "someday" && !isPastEvent(t, today),
        )
        .sort(byDate),
    },
  ];
}
