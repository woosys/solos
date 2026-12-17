import { lazy, Suspense, useEffect, useState } from "react";
import {
  CalendarDays,
  Check,
  Eye,
  House,
  Inbox,
  LayoutGrid,
  Loader2,
  MoreHorizontal,
  Plus,
  Settings2,
  SquareTerminal,
  X,
} from "lucide-react";
import { AppContext, type App as Ctx } from "./context";
import { ItemEditor, ProjectEditor } from "./Editor";
import { areaLabel, detectLang, saveLang, UI, type Lang } from "./i18n";
import { api, dateKey, isOpen, isOverdue, occursOn } from "./lib";
import { AreaPage } from "./pages/AreaPage";
import { CalendarPage } from "./pages/CalendarPage";
import { InboxPage } from "./pages/Inbox";
// 터미널(xterm)과 채팅은 처음 열 때만 불러온다.
const TermPage = lazy(() =>
  import("./pages/Term").then((m) => ({ default: m.TermPage })),
);
const ChatPage = lazy(() =>
  import("./pages/Chat").then((m) => ({ default: m.ChatPage })),
);
import {
  AreasIndex,
  DonePage,
  MorePage,
  SomedayPage,
  TrashPage,
  WatchPage,
} from "./pages/Lists";
import { SettingsPage } from "./pages/Settings";
import { Today } from "./pages/Today";
import type { Draft, Modal, ServerInfo, Workspace } from "./types";

const route = () => location.hash.replace(/^#/, "") || "/today";
const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const DEFAULT_INFO: ServerInfo = {
  dataDir: "data",
  dbPath: "data/workspace.sqlite",
  port: 8790,
  features: { applications: false },
};

export default function App() {
  const [data, setData] = useState<Workspace | null>(null),
    [info, setInfo] = useState<ServerInfo>(DEFAULT_INFO),
    [lang, setLangState] = useState<Lang>(detectLang),
    [error, setError] = useState(""),
    [path, setPath] = useState(route()),
    [modal, setModal] = useState<Modal | null>(null),
    [toast, setToast] = useState(""),
    [today, setToday] = useState(dateKey());
  const setLang = (next: Lang) => {
    setLangState(next);
    saveLang(next);
  };
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const t = UI[lang];
  const load = async () => {
    try {
      const [w, i] = await Promise.all([
        api("/workspace"),
        api("/info").catch(() => DEFAULT_INFO),
      ]);
      setData(w);
      setInfo(i);
      setToday(dateKey());
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    load();
    const onHash = () => {
      setPath(route());
      window.scrollTo(0, 0);
    };
    // 휴대폰에서 다시 열거나 캘린더 동기화가 바꿨을 수 있으니 돌아올 때마다 새로 읽는다.
    const onVisible = () => document.visibilityState === "visible" && load();
    window.addEventListener("hashchange", onHash);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(t);
  }, [toast]);
  if (!data)
    return (
      <div className="loading-screen">
        <img src="/icon.svg" width="44" alt="" />
        {error ? (
          <>
            <p>{error}</p>
            <button className="button" onClick={load}>
              {t.retry}
            </button>
          </>
        ) : (
          <Loader2 className="spin" size={22} />
        )}
      </div>
    );
  const [page, param] = path.split("/").filter(Boolean);
  const termName = page === "term" && param ? decoded(param) : undefined;
  const chatName = page === "chat" && param ? decoded(param) : undefined;
  const go = (r: string) => {
    location.hash = r;
  };
  const ctx: Ctx = {
    data,
    info,
    today,
    lang,
    setLang,
    t,
    areaName: (a) => areaLabel(a, lang),
    area: (id) => data.areas.find((a) => a.id === id),
    color: (t) =>
      t.gcal_color ||
      data.areas.find((a) => a.id === t.area_id)?.color ||
      "#9a9a90",
    project: (id) => data.projects.find((p) => p.id === id),
    open: setModal,
    go,
    reload: load,
    mutate: async (p, method, body, message = t.saved) => {
      try {
        const r = await api(p, method, body);
        await load();
        setToast(message);
        return r;
      } catch (e) {
        setToast((e as Error).message);
        throw e;
      }
    },
  };
  // ＋ 버튼은 지금 보는 화면에 맞춰 기본값을 채운다.
  const draft: Draft =
    page === "area" && param !== "none"
      ? { area_id: param }
      : page === "watch"
        ? { kind: "watch" }
        : page === "someday"
          ? { kind: "someday" }
          : page === "calendar"
            ? { kind: "event", start_date: today }
            : {};
  const open = data.tasks.filter(isOpen);
  const counts = {
    today: open.filter(
      (t) => isOverdue(t, today) || (t.kind === "task" && occursOn(t, today)),
    ).length,
    watch: open.filter(
      (t) => t.kind === "watch" && t.next_check && t.next_check <= today,
    ).length,
    someday: open.filter((t) => t.kind === "someday").length,
    none: open.filter((t) => !t.area_id).length,
  };
  const areaCount = (id: string) =>
    open.filter((t) => t.kind === "task" && t.area_id === id).length;
  const nav = (
    r: string,
    label: React.ReactNode,
    n?: number,
    active = path.startsWith(r),
  ) => (
    <a
      key={r}
      href={"#" + r}
      className={"nav-item" + (active ? " active" : "")}
    >
      {label}
      {!!n && <b>{n}</b>}
    </a>
  );
  const pages: Record<string, () => React.ReactNode> = {
    today: () => <Today />,
    calendar: () => <CalendarPage />,
    inbox: () => <InboxPage id={param} />,
    term: () => (
      <Suspense fallback={<Loader2 className="spin" size={22} />}>
        <TermPage name={termName} />
      </Suspense>
    ),
    chat: () =>
      chatName ? (
        <Suspense fallback={<Loader2 className="spin" size={22} />}>
          <ChatPage name={chatName} key={chatName} />
        </Suspense>
      ) : (
        <Suspense fallback={<Loader2 className="spin" size={22} />}>
          <TermPage />
        </Suspense>
      ),
    area: () => <AreaPage id={param || "none"} />,
    areas: () => <AreasIndex />,
    watch: () => <WatchPage />,
    someday: () => <SomedayPage />,
    done: () => <DonePage />,
    trash: () => <TrashPage />,
    settings: () => <SettingsPage />,
    more: () => <MorePage />,
  };
  const tab = (
    r: string,
    icon: React.ReactNode,
    label: string,
    also: string[] = [],
    n = 0,
  ) => (
    <a
      href={"#" + r}
      className={[r, ...also].some((x) => path.startsWith(x)) ? "active" : ""}
    >
      {icon}
      <span>{label}</span>
      {n > 0 && <b className="tab-badge">{n}</b>}
    </a>
  );
  return (
    <AppContext.Provider value={ctx}>
      <div className={"shell" + (termName || chatName ? " term-mode" : "")}>
        <aside className="sidebar">
          <a className="brand" href="#/today">
            <img src="/icon.svg" alt="" />
            <b>
              solos<span>.</span>
            </b>
          </a>
          <nav>
            {nav(
              "/today",
              <>
                <House size={17} />
                {t.today}
              </>,
              counts.today,
            )}
            {nav(
              "/calendar",
              <>
                <CalendarDays size={17} />
                {t.calendar}
              </>,
            )}
            {nav(
              "/inbox",
              <>
                <Inbox size={17} />
                {t.inbox}
              </>,
              data.unread,
            )}
            {nav(
              "/term",
              <>
                <SquareTerminal size={17} />
                {t.terminal}
              </>,
              undefined,
              path.startsWith("/term") || path.startsWith("/chat"),
            )}
            <span className="nav-heading">{t.categories}</span>
            {data.areas.map((a) =>
              nav(
                "/area/" + a.id,
                <>
                  <i className="dot" style={{ background: a.color }} />
                  {areaLabel(a, lang)}
                </>,
                areaCount(a.id),
                path === "/area/" + a.id,
              ),
            )}
            {counts.none > 0 &&
              nav(
                "/area/none",
                <>
                  <i className="dot" style={{ background: "var(--none)" }} />
                  {t.uncategorized}
                </>,
                counts.none,
                path === "/area/none",
              )}
            <span className="nav-divider" />
            {nav(
              "/watch",
              <>
                <Eye size={17} />
                {t.watch}
              </>,
              counts.watch,
            )}
            {nav(
              "/someday",
              <>
                <span className="emoji">💭</span>
                {t.someday}
              </>,
              counts.someday,
            )}
            {nav(
              "/done",
              <>
                <span className="emoji">✅</span>
                {t.done}
              </>,
            )}
            {nav(
              "/trash",
              <>
                <span className="emoji">🗑</span>
                {t.trash}
              </>,
              data.trash.length,
            )}
          </nav>
          <div className="sidebar-bottom">
            {nav(
              "/settings",
              <>
                <Settings2 size={16} />
                {t.settings}
              </>,
            )}
          </div>
        </aside>
        <main className="main">
          <div className="topbar">
            <button
              className="button primary add-button"
              onClick={() => setModal({ type: "item", draft })}
            >
              <Plus size={16} />
              {t.add}
            </button>
          </div>
          {error && (
            <div className="error-banner">
              {error}
              <button onClick={load}>{t.reload}</button>
            </div>
          )}
          {(pages[page] || pages.today)()}
        </main>
        <nav className="bottom-tabs">
          {tab("/today", <House size={21} />, t.today)}
          {tab("/calendar", <CalendarDays size={21} />, t.calendar)}
          {tab("/inbox", <Inbox size={21} />, t.inbox, [], data.unread)}
          {tab("/term", <SquareTerminal size={21} />, t.terminal, ["/chat"])}
          {tab("/areas", <LayoutGrid size={21} />, t.areasShort, ["/area/"])}
          {tab("/watch", <Eye size={21} />, t.watch)}
          {tab("/more", <MoreHorizontal size={21} />, t.more, [
            "/someday",
            "/done",
            "/trash",
            "/settings",
          ])}
        </nav>
        <button
          className="fab"
          aria-label={t.add}
          onClick={() => setModal({ type: "item", draft })}
        >
          <Plus size={26} />
        </button>
        {toast && (
          <div className="toast" role="status">
            <Check size={15} />
            {toast}
            <button aria-label={t.dismissNotice} onClick={() => setToast("")}>
              <X size={14} />
            </button>
          </div>
        )}
        {modal?.type === "item" && (
          <ItemEditor
            item={modal.item}
            draft={modal.draft}
            close={() => setModal(null)}
          />
        )}
        {modal?.type === "project" && (
          <ProjectEditor
            project={modal.project}
            area={modal.area}
            close={() => setModal(null)}
          />
        )}
      </div>
    </AppContext.Provider>
  );
}
