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
  const { data, info, today, t, areaName, area, open } = useApp();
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
    ["todo", t.tabTasks, todo.length],
    ["watch", t.tabWatch, watch.length],
    ["someday", t.tabSomeday, someday.length],
    ["links", t.tabLinks, linked.length],
  ];
  if (id === "career" && info.features.applications)
    tabs.push(["apps", t.tabApps]);
  const kind =
    tab === "watch" ? "watch" : tab === "someday" ? "someday" : "task";
  const list = tab === "watch" ? watch : tab === "someday" ? someday : todo;
  return (
    <>
      <PageHead
        title={a ? areaName(a) : t.uncategorized}
        color={a?.color || "var(--none)"}
        sub={
          a
            ? t.openTasksCount(todo.filter((x) => x.kind === "task").length)
            : t.uncategorizedSub
        }
      />
      {a && (
        <div className="project-chips">
          <button
            className={filter === "all" ? "on" : ""}
            onClick={() => setFilter("all")}
          >
            {t.all}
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
              aria-label={t.editProject}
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
            <Plus size={13} /> {t.project}
          </button>
        </div>
      )}
      <div className="tabs" role="tablist">
        {tabs.map(([tb, name, n]) => (
          <button
            key={tb}
            role="tab"
            aria-selected={tab === tb}
            className={tab === tb ? "on" : ""}
            onClick={() => setTab(tb)}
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
                ? t.quickAddWatch
                : tab === "someday"
                  ? t.quickAddSomeday
                  : t.quickAddTask
            }
          />
          <div className="panel rows">
            {list.map((item) => (
              <ItemRow item={item} key={item.id} showArea={!a} />
            ))}
            {!list.length && <Empty icon={ListTodo} title={t.nothingYet} />}
          </div>
        </>
      )}
      {tab === "links" && <Links items={linked} />}
      {tab === "apps" && <Applications />}
    </>
  );
}

function Links({ items }: { items: Item[] }) {
  const { open, t } = useApp();
  if (!items.length)
    return (
      <Empty icon={Link2} title={t.noLinksTitle}>
        <p>{t.noLinksDesc}</p>
      </Empty>
    );
  return (
    <div className="panel link-list">
      {items.map((item) => (
        <div key={item.id} className="link-group">
          <button
            className="link-owner"
            onClick={() => open({ type: "item", item })}
          >
            {item.title}
          </button>
          {item.links.map((l, i) =>
            /^https?:\/\//.test(l) ? (
              <a key={i} href={l} target="_blank" rel="noreferrer noopener">
                <ExternalLink size={13} />
                {l}
              </a>
            ) : (
              <button
                key={i}
                className="path"
                title={t.copyPath}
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
  const { t } = useApp();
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
  if (!years) return <p className="subtle">{t.loading}</p>;
  if (!years.length)
    return <Empty icon={FolderOpen} title={t.noAppsTitle} />;
  const { year, rows } = years[0];
  const shown = all ? rows : rows.filter((r) => !r.ended);
  return (
    <div className="panel apps">
      <div className="apps-head">
        <span>
          {t.appsSummary(year, rows.filter((r) => !r.ended).length, rows.length)}
        </span>
        <label className="toggle">
          <input
            type="checkbox"
            checked={all}
            onChange={(e) => setAll(e.target.checked)}
          />
          {t.showEnded}
        </label>
      </div>
      <p className="subtle">{t.appsSub}</p>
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
              <div className="app-next">
                {t.appsNext}: {r.next}
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
