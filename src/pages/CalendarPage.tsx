import { useEffect, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Empty, ItemRow, PageHead } from "../components";
import { useApp } from "../context";
import {
  addDays,
  byDate,
  dateKey,
  daysBetween,
  hm,
  longDate,
  occursOn,
  span,
} from "../lib";
import type { Item } from "../types";

// 한 주 안에서 항목이 차지하는 칸. 구글 캘린더처럼 여러 날 일정은 이어진 막대로 그린다.
type Seg = {
  t: Item;
  s: number;
  e: number;
  lane: number;
  bar: boolean;
  left: boolean;
  right: boolean;
};
function range(t: Item): [string, string] | null {
  if (t.kind === "event") return span(t);
  if (t.kind !== "task") return null;
  const d = t.due_date || (t.start_at && dateKey(new Date(t.start_at)));
  return d ? [d, d] : null;
}
function layout(items: Item[], ws: string): Seg[] {
  const we = addDays(ws, 6);
  const segs: (Seg & { len: number })[] = [];
  for (const t of items) {
    const r = range(t);
    if (!r || r[1] < ws || r[0] > we) continue;
    segs.push({
      t,
      s: daysBetween(ws, r[0] < ws ? ws : r[0]),
      e: daysBetween(ws, r[1] > we ? we : r[1]),
      lane: 0,
      bar: !(t.kind === "event" && t.start_at && r[0] === r[1]), // 하루짜리 시간 일정만 점 + 시각
      left: r[0] < ws,
      right: r[1] > we,
      len: daysBetween(r[0], r[1]),
    });
  }
  // 여러 날 → 종일 → 시간 순, 같은 줄에 겹치지 않게 위에서부터 채운다.
  segs.sort(
    (a, b) =>
      Number(b.len > 0) - Number(a.len > 0) ||
      a.s - b.s ||
      b.len - a.len ||
      Number(b.bar) - Number(a.bar) ||
      (a.t.start_at || "").localeCompare(b.t.start_at || "") ||
      a.t.title.localeCompare(b.t.title),
  );
  const lanes: boolean[][] = [];
  for (const g of segs) {
    let l = 0;
    while (lanes[l]?.slice(g.s, g.e + 1).some(Boolean)) l++;
    lanes[l] ||= Array(7).fill(false);
    for (let c = g.s; c <= g.e; c++) lanes[l][c] = true;
    g.lane = l;
  }
  return segs;
}
const useNarrow = () => {
  const [narrow, setNarrow] = useState(window.innerWidth < 900);
  useEffect(() => {
    const f = () => setNarrow(window.innerWidth < 900);
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return narrow;
};

export function CalendarPage() {
  const { data, today, lang, t, open, color } = useApp();
  const narrow = useNarrow(),
    max = narrow ? 3 : 4;
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [day, setDay] = useState(today);
  const items = data.tasks.filter(
    (t) => t.kind === "task" || t.kind === "event",
  );
  const first = dateKey(
    new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay()),
  );
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const weeks = Array.from(
    { length: Math.ceil((month.getDay() + days) / 7) },
    (_, i) => addDays(first, i * 7),
  );
  const shift = (n: number) =>
    setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const dayItems = items.filter((t) => occursOn(t, day)).sort(byDate);
  return (
    <>
      <PageHead title={t.calendar} sub={t.calendarSub} />
      <div className="calendar-layout">
        <section className="panel calendar">
          <div className="calendar-head">
            <h2>{t.monthTitle(month.getFullYear(), month.getMonth() + 1)}</h2>
            <div>
              <button
                className="icon-button"
                aria-label={t.prevMonth}
                onClick={() => shift(-1)}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                className="button small"
                onClick={() => {
                  const d = new Date();
                  setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
                  setDay(today);
                }}
              >
                {t.today}
              </button>
              <button
                className="icon-button"
                aria-label={t.nextMonth}
                onClick={() => shift(1)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </div>
          <div className="calendar-week">
            {t.weekdays.map((x) => (
              <span key={x}>{x}</span>
            ))}
          </div>
          {weeks.map((ws) => {
            const segs = layout(items, ws);
            const more = Array.from(
              { length: 7 },
              (_, c) =>
                segs.filter((g) => g.lane >= max && g.s <= c && c <= g.e)
                  .length,
            );
            return (
              <div
                className="week"
                key={ws}
                style={{ "--lanes": max } as React.CSSProperties}
              >
                {Array.from({ length: 7 }, (_, c) => {
                  const k = addDays(ws, c),
                    d = new Date(k + "T00:00:00");
                  return (
                    <button
                      key={k}
                      className={
                        "day" +
                        (d.getMonth() !== month.getMonth() ? " outside" : "") +
                        (k === today ? " today" : "") +
                        (k === day ? " chosen" : "")
                      }
                      style={{ gridColumn: c + 1 }}
                      onClick={() => setDay(k)}
                      aria-label={longDate(k, lang)}
                    >
                      <span className="day-number">{d.getDate()}</span>
                    </button>
                  );
                })}
                {segs
                  .filter((g) => g.lane < max)
                  .map((g) => {
                    const c = color(g.t);
                    return (
                      <button
                        key={g.t.id}
                        className={
                          "seg" +
                          (g.bar ? " bar" : " timed") +
                          (g.left ? " l" : "") +
                          (g.right ? " r" : "") +
                          (g.t.status === "done" ? " done" : "")
                        }
                        style={
                          {
                            gridColumn: `${g.s + 1} / ${g.e + 2}`,
                            gridRow: g.lane + 2,
                            ...(g.bar ? { background: c } : { "--c": c }),
                          } as React.CSSProperties
                        }
                        title={g.t.title}
                        onClick={() => open({ type: "item", item: g.t })}
                      >
                        {!g.bar && <i />}
                        {!g.bar && !narrow && (
                          <span className="time">{hm(g.t.start_at!)}</span>
                        )}
                        {g.t.title}
                      </button>
                    );
                  })}
                {more.map((n, c) =>
                  n ? (
                    <button
                      key={c}
                      className="more"
                      style={{ gridColumn: c + 1, gridRow: max + 2 }}
                      onClick={() => setDay(addDays(ws, c))}
                    >
                      +{n}
                    </button>
                  ) : null,
                )}
              </div>
            );
          })}
        </section>
        <section className="panel day-panel">
          <div className="day-head">
            <h2>{longDate(day, lang)}</h2>
            <button
              className="icon-button"
              aria-label={t.addEventOnDay}
              onClick={() =>
                open({
                  type: "item",
                  draft: { kind: "event", start_date: day },
                })
              }
            >
              <Plus size={18} />
            </button>
          </div>
          {dayItems.map((item) => (
            <ItemRow item={item} key={item.id} />
          ))}
          {!dayItems.length && <Empty icon={CalendarDays} title={t.emptyDay} />}
        </section>
      </div>
    </>
  );
}
