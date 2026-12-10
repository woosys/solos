import { Sun } from "lucide-react";
import { Empty, ItemRow, PageHead, QuickAdd, Section } from "../components";
import { useApp } from "../context";
import { longDate, todaySections } from "../lib";

export function Today() {
  const { data, today, lang, t, go } = useApp();
  const sections = todaySections(data.tasks, today, lang).filter(
    (s) => s.items.length,
  );
  const get = (id: string) => sections.find((s) => s.id === id)?.items || [];
  const now = get("today"),
    tasksToday = now.filter((t) => t.kind === "task").length,
    overdue = get("overdue").length;
  return (
    <>
      <PageHead
        title={longDate(today, lang)}
        sub={
          sections.length
            ? t.todaySub(tasksToday, now.length - tasksToday, overdue)
            : t.todayEmpty
        }
      />
      <QuickAdd placeholder={t.todayQuickAdd} />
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
                {t.viewAll}
              </button>
            )
          }
        >
          {(s.id === "unsorted" ? s.items.slice(0, 8) : s.items).map((item) => (
            <ItemRow item={item} key={item.id} showArea={s.id !== "unsorted"} />
          ))}
        </Section>
      ))}
      {!sections.length && (
        <Empty icon={Sun} title={t.todayEmptyTitle}>
          <p>{t.todayEmptyDesc}</p>
        </Empty>
      )}
    </>
  );
}
