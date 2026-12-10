import { Sun } from "lucide-react";
import { Empty, ItemRow, PageHead, QuickAdd, Section } from "../components";
import { useApp } from "../context";
import { longDate, todaySections } from "../lib";

export function Today() {
  const { data, today, go } = useApp();
  const sections = todaySections(data.tasks, today).filter(
    (s) => s.items.length,
  );
  const get = (id: string) => sections.find((s) => s.id === id)?.items || [];
  const now = get("today"),
    tasksToday = now.filter((t) => t.kind === "task").length,
    overdue = get("overdue").length;
  return (
    <>
      <PageHead
        title={longDate(today)}
        sub={
          sections.length
            ? `오늘 할 일 ${tasksToday} · 일정 ${now.length - tasksToday}${overdue ? ` · 밀린 것 ${overdue}` : ""}`
            : "할 일이 없어요."
        }
      />
      <QuickAdd placeholder="빠르게 적기 — Enter (분류는 나중에)" />
      {sections.map((s) => (
        <Section
          key={s.id}
          title={s.title}
          icon={s.icon}
          count={s.items.length}
          tone={s.id === "overdue" ? "late" : undefined}
          action={
            s.id === "unsorted" && (
              <button className="text-button" onClick={() => go("/area/none")}>
                모두 보기
              </button>
            )
          }
        >
          {(s.id === "unsorted" ? s.items.slice(0, 8) : s.items).map((t) => (
            <ItemRow item={t} key={t.id} showArea={s.id !== "unsorted"} />
          ))}
        </Section>
      ))}
      {!sections.length && (
        <Empty icon={Sun} title="오늘은 비어 있어요">
          <p>위 칸에 바로 적거나 ＋로 추가하세요.</p>
        </Empty>
      )}
    </>
  );
}
