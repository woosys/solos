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
  const { data, today } = useApp();
  const w = data.tasks
    .filter((t) => t.kind === "watch" && isOpen(t))
    .sort(byDate);
  const due = w.filter((t) => t.next_check && t.next_check <= today),
    later = w.filter((t) => t.next_check && t.next_check > today),
    undated = w.filter((t) => !t.next_check);
  return (
    <>
      <PageHead
        title="신경 쓸 것"
        sub="당장 할 일은 아니지만 때때로 확인할 것. 확인할 날이 되면 오늘 화면에 떠요."
      />
      <QuickAdd kind="watch" placeholder="신경 쓸 것 추가 — Enter" />
      {due.length > 0 && (
        <Section title="확인할 때 됨" count={due.length} tone="soon">
          {due.map((t) => (
            <ItemRow item={t} key={t.id} />
          ))}
        </Section>
      )}
      {later.length > 0 && (
        <Section title="예정" count={later.length}>
          {later.map((t) => (
            <ItemRow item={t} key={t.id} />
          ))}
        </Section>
      )}
      {undated.length > 0 && (
        <Section title="확인 날짜 없음" count={undated.length}>
          {undated.map((t) => (
            <ItemRow item={t} key={t.id} />
          ))}
        </Section>
      )}
      {!w.length && <Empty icon={Eye} title="지켜볼 게 없어요" />}
    </>
  );
}

export function SomedayPage() {
  const { data } = useApp();
  const s = data.tasks
    .filter((t) => t.kind === "someday" && isOpen(t))
    .sort(byDate);
  const groups = [...data.areas.map((a) => a.id), null]
    .map((id) => [id, s.filter((t) => t.area_id === id)] as const)
    .filter(([, ts]) => ts.length);
  return (
    <>
      <PageHead title="언젠가" sub="지금은 아니지만 언젠가 하고 싶은 것." />
      <QuickAdd kind="someday" placeholder="언젠가 할 것 추가 — Enter" />
      {groups.map(([id, ts]) => (
        <section className="section" key={id || "none"}>
          <header>
            <h2>
              <AreaTag id={id} />
            </h2>
            <span className="count">{ts.length}</span>
          </header>
          <div className="rows">
            {ts.map((t) => (
              <ItemRow item={t} key={t.id} showArea={false} />
            ))}
          </div>
        </section>
      ))}
      {!s.length && <Empty icon={Inbox} title="비어 있어요" />}
    </>
  );
}

export function DonePage() {
  const { data } = useApp();
  const done = data.tasks
    .filter((t) => t.status === "done")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, 300);
  const groups = new Map<string, typeof done>();
  for (const t of done) {
    const k = dateKey(new Date(t.updated_at));
    groups.set(k, [...(groups.get(k) || []), t]);
  }
  return (
    <>
      <PageHead
        title="완료"
        sub="끝낸 것. 체크를 풀면 다시 할 일로 돌아가요."
      />
      {[...groups].map(([k, ts]) => (
        <Section key={k} title={md(k)} count={ts.length}>
          {ts.map((t) => (
            <ItemRow item={t} key={t.id} />
          ))}
        </Section>
      ))}
      {!done.length && <Empty icon={CheckCheck} title="아직 끝낸 게 없어요" />}
    </>
  );
}

export function TrashPage() {
  const { data, today, mutate } = useApp();
  const [confirm, setConfirm] = useState<string | null>(null);
  return (
    <>
      <PageHead title="휴지통" sub="지운 항목은 30일 뒤 영구 삭제돼요." />
      <div className="panel rows">
        {data.trash.map((t) => {
          const left =
            30 - daysBetween(dateKey(new Date(t.deleted_at!)), today);
          return (
            <div className="item-row trashed" key={t.id}>
              <div className="item-main static">
                <span className="item-title">{t.title}</span>
                <span className="item-meta">
                  <AreaTag id={t.area_id} />
                  <span>{left > 0 ? `${left}일 뒤 삭제` : "곧 삭제"}</span>
                </span>
              </div>
              <button
                className="button small"
                onClick={() =>
                  mutate(
                    "/tasks/" + t.id + "/restore",
                    "POST",
                    undefined,
                    "복원했어요.",
                  ).catch(() => {})
                }
              >
                <ArchiveRestore size={14} />
                복원
              </button>
              <button
                className="text-button danger"
                onClick={() => {
                  if (confirm !== t.id) return setConfirm(t.id);
                  mutate(
                    "/tasks/" + t.id,
                    "DELETE",
                    undefined,
                    "영구 삭제했어요.",
                  ).catch(() => {});
                }}
              >
                <Trash2 size={14} />
                {confirm === t.id ? "정말 삭제" : "영구 삭제"}
              </button>
            </div>
          );
        })}
        {!data.trash.length && (
          <Empty icon={Trash2} title="휴지통이 비어 있어요" />
        )}
      </div>
    </>
  );
}

// 휴대폰 하단 탭의 "분류"와 "더보기".
export function AreasIndex() {
  const { data, go } = useApp();
  const open = data.tasks.filter((t) => t.kind === "task" && isOpen(t));
  const none = data.tasks.filter((t) => !t.area_id && isOpen(t)).length;
  return (
    <>
      <PageHead title="분류" />
      <div className="area-grid">
        {data.areas.map((a) => (
          <button
            key={a.id}
            className="area-card"
            style={{ "--c": a.color } as React.CSSProperties}
            onClick={() => go("/area/" + a.id)}
          >
            <i />
            <strong>{a.name}</strong>
            <span>{open.filter((t) => t.area_id === a.id).length}</span>
          </button>
        ))}
        <button
          className="area-card"
          style={{ "--c": "var(--none)" } as React.CSSProperties}
          onClick={() => go("/area/none")}
        >
          <i />
          <strong>분류 안 됨</strong>
          <span>{none}</span>
        </button>
      </div>
    </>
  );
}

export function MorePage() {
  const { data, go } = useApp();
  const rows: [string, string, number?][] = [
    [
      "/someday",
      "💭 언젠가",
      data.tasks.filter((t) => t.kind === "someday" && isOpen(t)).length,
    ],
    ["/done", "✅ 완료"],
    ["/trash", "🗑 휴지통", data.trash.length],
    ["/settings", "⚙ 설정"],
  ];
  return (
    <>
      <PageHead title="더보기" />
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
