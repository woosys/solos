import { useEffect, useState } from "react";
import {
  Copy,
  ExternalLink,
  FolderOpen,
  Link2,
  ListTodo,
  Pencil,
  Plus,
} from "lucide-react";
import { Empty, ItemRow, PageHead, QuickAdd } from "../components";
import { useApp } from "../context";
import { api, byDate, isOpen, isPastEvent } from "../lib";
import type { Application, Item } from "../types";

type Tab = "todo" | "watch" | "someday" | "links" | "apps";

export function AreaPage({ id }: { id: string }) {
  const { data, info, today, area, open } = useApp();
  const a = area(id === "none" ? null : id);
  const [tab, setTab] = useState<Tab>("todo"),
    [filter, setFilter] = useState("all");
  useEffect(() => {
    setTab("todo");
    setFilter("all");
  }, [id]);
  const projects = data.projects.filter(
    (p) => a && p.area_id === a.id && p.status !== "done",
  );
  const mine = data.tasks.filter(
    (t) =>
      (a ? t.area_id === a.id : !t.area_id) &&
      (filter === "all" || t.project_id === filter),
  );
  const todo = mine
    .filter(
      (t) =>
        (t.kind === "task" && isOpen(t)) ||
        (t.kind === "event" && !isPastEvent(t, today)),
    )
    .sort(byDate);
  const watch = mine
    .filter((t) => t.kind === "watch" && isOpen(t))
    .sort(byDate);
  const someday = mine
    .filter((t) => t.kind === "someday" && isOpen(t))
    .sort(byDate);
  const linked = mine.filter((t) => t.links.length > 0);
  const tabs: [Tab, string, number?][] = [
    ["todo", "할 일", todo.length],
    ["watch", "신경 쓸 것", watch.length],
    ["someday", "언젠가", someday.length],
    ["links", "자료", linked.length],
  ];
  if (id === "career" && info.features.applications)
    tabs.push(["apps", "지원 현황"]);
  const kind =
    tab === "watch" ? "watch" : tab === "someday" ? "someday" : "task";
  const list = tab === "watch" ? watch : tab === "someday" ? someday : todo;
  return (
    <>
      <PageHead
        title={a?.name || "분류 안 됨"}
        color={a?.color || "var(--none)"}
        sub={
          a
            ? `열린 할 일 ${todo.filter((t) => t.kind === "task").length}`
            : "카테고리를 정하지 않은 항목이에요."
        }
      />
      {a && (
        <div className="project-chips">
          <button
            className={filter === "all" ? "on" : ""}
            onClick={() => setFilter("all")}
          >
            전체
          </button>
          {projects.map((p) => (
            <button
              key={p.id}
              className={filter === p.id ? "on" : ""}
              onClick={() => setFilter(filter === p.id ? "all" : p.id)}
            >
              {p.name}
            </button>
          ))}
          {filter !== "all" && (
            <button
              className="ghost"
              aria-label="프로젝트 편집"
              onClick={() =>
                open({
                  type: "project",
                  project: data.projects.find((p) => p.id === filter),
                })
              }
            >
              <Pencil size={13} />
            </button>
          )}
          <button
            className="ghost"
            onClick={() => open({ type: "project", area: a.id })}
          >
            <Plus size={13} /> 프로젝트
          </button>
        </div>
      )}
      <div className="tabs" role="tablist">
        {tabs.map(([t, name, n]) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? "on" : ""}
            onClick={() => setTab(t)}
          >
            {name}
            {!!n && <span>{n}</span>}
          </button>
        ))}
      </div>
      {(tab === "todo" || tab === "watch" || tab === "someday") && (
        <>
          <QuickAdd
            area={a?.id || null}
            kind={kind}
            placeholder={
              tab === "watch"
                ? "신경 쓸 것 추가 — Enter"
                : tab === "someday"
                  ? "언젠가 할 것 추가 — Enter"
                  : "할 일 추가 — Enter"
            }
          />
          <div className="panel rows">
            {list.map((t) => (
              <ItemRow item={t} key={t.id} showArea={!a} />
            ))}
            {!list.length && <Empty icon={ListTodo} title="아직 없어요" />}
          </div>
        </>
      )}
      {tab === "links" && <Links items={linked} />}
      {tab === "apps" && <Applications />}
    </>
  );
}

function Links({ items }: { items: Item[] }) {
  const { open } = useApp();
  if (!items.length)
    return (
      <Empty icon={Link2} title="걸어 둔 자료가 없어요">
        <p>항목을 열어 URL이나 로컬 파일 경로를 붙이면 여기 모여요.</p>
      </Empty>
    );
  return (
    <div className="panel link-list">
      {items.map((t) => (
        <div key={t.id} className="link-group">
          <button
            className="link-owner"
            onClick={() => open({ type: "item", item: t })}
          >
            {t.title}
          </button>
          {t.links.map((l, i) =>
            /^https?:\/\//.test(l) ? (
              <a key={i} href={l} target="_blank" rel="noreferrer noopener">
                <ExternalLink size={13} />
                {l}
              </a>
            ) : (
              <button
                key={i}
                className="path"
                title="경로 복사"
                onClick={() => navigator.clipboard?.writeText(l)}
              >
                <Copy size={13} />
                {l}
              </button>
            ),
          )}
        </div>
      ))}
    </div>
  );
}

function Applications() {
  const [years, setYears] = useState<
      { year: string; rows: Application[] }[] | null
    >(null),
    [err, setErr] = useState(""),
    [all, setAll] = useState(false);
  useEffect(() => {
    api("/applications")
      .then((r) => setYears(r.years))
      .catch((e) => setErr(e.message));
  }, []);
  if (err) return <div className="form-error">{err}</div>;
  if (!years) return <p className="subtle">불러오는 중…</p>;
  if (!years.length)
    return <Empty icon={FolderOpen} title="지원 현황표를 찾지 못했어요" />;
  const { year, rows } = years[0];
  const shown = all ? rows : rows.filter((r) => !r.ended);
  return (
    <div className="panel apps">
      <div className="apps-head">
        <span>
          {year} · 진행 중 {rows.filter((r) => !r.ended).length} / 전체{" "}
          {rows.length}
        </span>
        <label className="toggle">
          <input
            type="checkbox"
            checked={all}
            onChange={(e) => setAll(e.target.checked)}
          />
          끝난 것도 보기
        </label>
      </div>
      <p className="subtle">
        설정된 지원 현황 폴더의 README를 읽기 전용으로 보여줘요.
      </p>
      <div className="app-list">
        {shown.map((r, i) => (
          <article
            key={i}
            className={"app" + (r.ended ? " ended" : "")}
            title={r.path || undefined}
          >
            <div className="app-top">
              <strong>{r.company}</strong>
              <span className="app-deadline">{r.deadline}</span>
            </div>
            <div className="app-role">{r.role}</div>
            <div className="app-status">{r.status}</div>
            {r.next && r.next !== "없음" && (
              <div className="app-next">다음: {r.next}</div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
