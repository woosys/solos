import {
  ArchiveRestore,
  CheckCheck,
  ChevronRight,
  Eye,
  Inbox,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import {
  AreaTag,
  Empty,
  ItemRow,
  PageHead,
  QuickAdd,
  Section,
} from "../components";
import { useApp } from "../context";
import { byDate, daysBetween, dateKey, isOpen, md } from "../lib";

export function WatchPage() {
  const { data, today, t } = useApp();
  const w = data.tasks
    .filter((x) => x.kind === "watch" && isOpen(x))
    .sort(byDate);
  const due = w.filter((x) => x.next_check && x.next_check <= today),
    later = w.filter((x) => x.next_check && x.next_check > today),
    undated = w.filter((x) => !x.next_check);
  return (
    <>
      <PageHead title={t.watch} sub={t.watchSub} />
      <QuickAdd kind="watch" placeholder={t.quickAddWatch} />
      {due.length > 0 && (
        <Section title={t.watchDue} count={due.length} tone="soon">
          {due.map((x) => (
            <ItemRow item={x} key={x.id} />
          ))}
        </Section>
      )}
      {later.length > 0 && (
        <Section title={t.watchLater} count={later.length}>
          {later.map((x) => (
            <ItemRow item={x} key={x.id} />
          ))}
        </Section>
      )}
      {undated.length > 0 && (
        <Section title={t.watchUndated} count={undated.length}>
          {undated.map((x) => (
            <ItemRow item={x} key={x.id} />
          ))}
        </Section>
      )}
      {!w.length && <Empty icon={Eye} title={t.watchEmpty} />}
    </>
  );
}

export function SomedayPage() {
  const { data, t } = useApp();
  const s = data.tasks
    .filter((x) => x.kind === "someday" && isOpen(x))
    .sort(byDate);
  const groups = [...data.areas.map((a) => a.id), null]
    .map((id) => [id, s.filter((x) => x.area_id === id)] as const)
    .filter(([, ts]) => ts.length);
  return (
    <>
      <PageHead title={t.someday} sub={t.somedaySub} />
      <QuickAdd kind="someday" placeholder={t.quickAddSomeday} />
      {groups.map(([id, ts]) => (
        <section className="section" key={id || "none"}>
          <header>
            <h2>
              <AreaTag id={id} />
            </h2>
            <span className="count">{ts.length}</span>
          </header>
          <div className="rows">
            {ts.map((x) => (
              <ItemRow item={x} key={x.id} showArea={false} />
            ))}
          </div>
        </section>
      ))}
      {!s.length && <Empty icon={Inbox} title={t.emptyList} />}
    </>
  );
}

export function DonePage() {
  const { data, lang, t } = useApp();
  const done = data.tasks
    .filter((x) => x.status === "done")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, 300);
  const groups = new Map<string, typeof done>();
  for (const x of done) {
    const k = dateKey(new Date(x.updated_at));
    groups.set(k, [...(groups.get(k) || []), x]);
  }
  return (
    <>
      <PageHead title={t.done} sub={t.doneSub} />
      {[...groups].map(([k, ts]) => (
        <Section key={k} title={md(k, lang)} count={ts.length}>
          {ts.map((x) => (
            <ItemRow item={x} key={x.id} />
          ))}
        </Section>
      ))}
      {!done.length && <Empty icon={CheckCheck} title={t.doneEmpty} />}
    </>
  );
}

export function TrashPage() {
  const { data, today, t, mutate } = useApp();
  const [confirm, setConfirm] = useState<string | null>(null);
  return (
    <>
      <PageHead title={t.trash} sub={t.trashSub} />
      <div className="panel rows">
        {data.trash.map((item) => {
          const left =
            30 - daysBetween(dateKey(new Date(item.deleted_at!)), today);
          return (
            <div className="item-row trashed" key={item.id}>
              <div className="item-main static">
                <span className="item-title">{item.title}</span>
                <span className="item-meta">
                  <AreaTag id={item.area_id} />
                  <span>{t.trashDaysLeft(left)}</span>
                </span>
              </div>
              <button
                className="button small"
                onClick={() =>
                  mutate(
                    "/tasks/" + item.id + "/restore",
                    "POST",
                    undefined,
                    t.restored,
                  ).catch(() => {})
                }
              >
                <ArchiveRestore size={14} />
                {t.restore}
              </button>
              <button
                className="text-button danger"
                onClick={() => {
                  if (confirm !== item.id) return setConfirm(item.id);
                  mutate(
                    "/tasks/" + item.id,
                    "DELETE",
                    undefined,
                    t.purged,
                  ).catch(() => {});
                }}
              >
                <Trash2 size={14} />
                {confirm === item.id ? t.confirmPurge : t.purge}
              </button>
            </div>
          );
        })}
        {!data.trash.length && <Empty icon={Trash2} title={t.trashEmpty} />}
      </div>
    </>
  );
}

// 휴대폰 하단 탭의 "분류"와 "더보기".
export function AreasIndex() {
  const { data, t, areaName, go } = useApp();
  const open = data.tasks.filter((x) => x.kind === "task" && isOpen(x));
  const none = data.tasks.filter((x) => !x.area_id && isOpen(x)).length;
  return (
    <>
      <PageHead title={t.areasShort} />
      <div className="area-grid">
        {data.areas.map((a) => (
          <button
            key={a.id}
            className="area-card"
            style={{ "--c": a.color } as React.CSSProperties}
            onClick={() => go("/area/" + a.id)}
          >
            <i />
            <strong>{areaName(a)}</strong>
            <span>{open.filter((x) => x.area_id === a.id).length}</span>
          </button>
        ))}
        <button
          className="area-card"
          style={{ "--c": "var(--none)" } as React.CSSProperties}
          onClick={() => go("/area/none")}
        >
          <i />
          <strong>{t.uncategorized}</strong>
          <span>{none}</span>
        </button>
      </div>
    </>
  );
}

export function MorePage() {
  const { data, t, go } = useApp();
  const rows: [string, string, number?][] = [
    [
      "/someday",
      `💭 ${t.someday}`,
      data.tasks.filter((x) => x.kind === "someday" && isOpen(x)).length,
    ],
    ["/done", `✅ ${t.done}`],
    ["/trash", `🗑 ${t.trash}`, data.trash.length],
    ["/settings", `⚙ ${t.settings}`],
  ];
  return (
    <>
      <PageHead title={t.more} />
      <div className="panel more">
        {rows.map(([r, name, n]) => (
          <button key={r} onClick={() => go(r)}>
            <span>{name}</span>
            {!!n && <span className="count">{n}</span>}
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
    </>
  );
}
