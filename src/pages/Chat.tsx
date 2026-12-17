// 채팅. tmux에 붙지 않고 에이전트 대화 기록에서 최근 메시지만 읽어 채팅처럼 보여 준다.
// 긴 세션도 기록 전체를 다시 그리지 않는다. 보내면 서버가 tmux 입력줄에 붙여 넣고 Enter를 친다.
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Loader2,
  Paperclip,
  Square,
  SquareTerminal,
  Zap,
} from "lucide-react";
import { useApp } from "../context";
import type { Dict, Lang } from "../i18n";
import { api, hm } from "../lib";
import { parse, type Block, type Inline } from "../markdown";
import { uploadAll } from "../upload";

type Msg = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string | null;
  notes?: string[];
  toolCount?: number;
  images?: number;
  pending?: number; // 보내고 아직 기록에 안 보인 내 메시지(보낸 시각)
  steer?: boolean; // 작업 중에 바로 보낸 것
};
type Page = {
  app: string;
  chatReady: boolean;
  busy: boolean;
  revision: string | null;
  source: string | null;
  unchanged?: boolean;
  hasMore?: boolean;
  nextBefore?: number | null;
  messages?: Msg[];
};
const APP_NAME: Record<string, string> = {
  agy: "agy",
  claude: "Claude",
  codex: "Codex",
};
const POLL = 2000;
const DRAFT_PREFIX = "solos.chatDraft.";
const enc = encodeURIComponent;
const same = (a: string, b: string) =>
  a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

export function ChatPage({ name }: { name: string }) {
  const { go, t, lang } = useApp();
  const [msgs, setMsgs] = useState<Msg[]>([]),
    [pending, setPending] = useState<Msg[]>([]),
    [info, setInfo] = useState<{
      app: string;
      chatReady: boolean;
      busy: boolean;
    } | null>(null),
    [more, setMore] = useState<{ has: boolean; before: number | null }>({
      has: false,
      before: null,
    }),
    [loadingMore, setLoadingMore] = useState(false),
    [error, setError] = useState(""),
    [note, setNote] = useState(""),
    [sending, setSending] = useState<"" | "send" | "now">(""),
    [kbOpen, setKbOpen] = useState(false),
    [draft, setDraft] = useState(
      () => localStorage.getItem(DRAFT_PREFIX + name) || "",
    );
  const list = useRef<HTMLDivElement>(null),
    ta = useRef<HTMLTextAreaElement>(null),
    fileIn = useRef<HTMLInputElement>(null),
    rev = useRef<{ revision: string | null; source: string | null }>({
      revision: null,
      source: null,
    }),
    stick = useRef(true), // 맨 아래를 보고 있었으면 새 메시지에 맞춰 내려간다
    keep = useRef<number | null>(null), // 이전 대화를 붙일 때 아래로부터의 거리
    pollNow = useRef<() => void>(() => {}),
    cur = useRef<Msg[]>([]);
  const setList = (next: Msg[]) => {
    cur.current = next;
    setMsgs(next);
  };
  const touch = useMemo(() => matchMedia("(pointer: coarse)").matches, []);
  const base = `/chat/${enc(name)}/messages`;
  const say = (msg: string, ms = 4000) => {
    setNote(msg);
    if (ms) setTimeout(() => setNote((n) => (n === msg ? "" : n)), ms);
  };

  // 새로 받은 최근 페이지를 붙인다. 같은 기록이면 위치(id)가 같은 것부터 바꾼다.
  const apply = (p: Page, reset = false) => {
    setInfo({ app: p.app, chatReady: p.chatReady, busy: p.busy });
    setError("");
    if (p.unchanged) return;
    const page = p.messages || [];
    const changedSource = rev.current.source !== p.source;
    rev.current = { revision: p.revision, source: p.source };
    const old = cur.current;
    const first = page.length ? Number(page[0].id) : Infinity;
    const last = old.length ? Number(old[old.length - 1].id) : -1;
    // 기록이 바뀌었거나(새 대화) 사이가 비면 통째로 바꾼다.
    if (reset || changedSource || !old.length || (p.hasMore && first > last)) {
      setList(page);
      setMore({ has: !!p.hasMore, before: p.nextBefore ?? null });
    } else setList([...old.filter((m) => Number(m.id) < first), ...page]);
    // 기록에 나타난 내 메시지는 임시 말풍선을 지운다.
    setPending((ps) =>
      ps.filter(
        (x) =>
          !page.some((m) => m.role === "user" && same(m.text, x.text)) &&
          Date.now() - (x.pending || 0) < 120000,
      ),
    );
  };

  useEffect(() => {
    let alive = true,
      timer = 0,
      busy = false;
    const poll = async (first = false) => {
      clearTimeout(timer);
      if (!alive) return;
      if (!busy && document.visibilityState === "visible") {
        busy = true;
        try {
          const q =
            first || !rev.current.revision
              ? "?limit=30"
              : `?limit=30&revision=${enc(rev.current.revision)}`;
          const p: Page = await api(base + q);
          if (alive) apply(p, first);
        } catch (e) {
          if (alive) setError((e as Error).message);
        }
        busy = false;
      }
      if (alive) timer = window.setTimeout(poll, POLL);
    };
    pollNow.current = () => poll();
    poll(true);
    const onVisible = () => document.visibilityState === "visible" && poll();
    document.addEventListener("visibilitychange", onVisible);
    // 키보드가 올라오면 보이는 영역(visualViewport)에 맞추고 하단 안전여백을 뺀다.
    const vv = window.visualViewport;
    const onViewport = () => {
      const r = document.documentElement.style;
      const open = !!vv && innerHeight - vv.height > 100;
      setKbOpen(open);
      if (open && vv) {
        r.setProperty("--vvh", vv.height + "px");
        r.setProperty("--vvt", vv.offsetTop + "px");
      } else {
        r.removeProperty("--vvh");
        r.removeProperty("--vvt");
      }
      if (stick.current)
        requestAnimationFrame(
          () =>
            list.current &&
            (list.current.scrollTop = list.current.scrollHeight),
        );
    };
    onViewport();
    vv?.addEventListener("resize", onViewport);
    vv?.addEventListener("scroll", onViewport);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      vv?.removeEventListener("resize", onViewport);
      vv?.removeEventListener("scroll", onViewport);
      document.documentElement.style.removeProperty("--vvh");
      document.documentElement.style.removeProperty("--vvt");
    };
  }, [name]);

  // 스크롤: 이전 대화를 붙였으면 보던 곳 유지, 아니면 맨 아래를 보고 있을 때만 따라 내려간다.
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (keep.current != null) {
      el.scrollTop = el.scrollHeight - keep.current;
      keep.current = null;
    } else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs, pending, info?.busy]);
  const onScroll = () => {
    const el = list.current;
    if (el)
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const loadMore = async () => {
    if (!more.before || loadingMore) return;
    setLoadingMore(true);
    try {
      const p: Page = await api(`${base}?limit=30&before=${more.before}`);
      if (p.source !== rev.current.source) return pollNow.current();
      const el = list.current;
      if (el) keep.current = el.scrollHeight - el.scrollTop;
      const old = cur.current;
      setList([
        ...(p.messages || []).filter((m) => !old.some((o) => o.id === m.id)),
        ...old,
      ]);
      setMore({ has: !!p.hasMore, before: p.nextBefore ?? null });
    } catch (e) {
      say((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };

  // 입력칸: 글 길이에 맞춰 늘어난다. 쓰던 글은 세션마다 기억한다.
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height =
      Math.min(
        el.scrollHeight,
        Math.round((window.visualViewport?.height || innerHeight) * 0.4),
      ) + "px";
    try {
      if (draft) localStorage.setItem(DRAFT_PREFIX + name, draft);
      else localStorage.removeItem(DRAFT_PREFIX + name);
    } catch {}
  }, [draft]);

  // now: 작업 중에 지금 턴에 끼워 넣는다(바로 보내기). 서버가 쉬는 중이면 평소처럼 보낸다.
  const submit = async (now = false) => {
    const text = draft;
    if (!text.trim() || sending) return;
    setSending(now ? "now" : "send");
    try {
      const r: { steered?: boolean } = await api(
        `/chat/${enc(name)}/send`,
        "POST",
        now ? { text, immediate: true } : { text },
      );
      setDraft("");
      stick.current = true;
      setPending((ps) => [
        ...ps,
        {
          id: "p" + Date.now(),
          role: "user",
          text: text.trim(),
          at: new Date().toISOString(),
          pending: Date.now(),
          steer: !!r?.steered,
        },
      ]);
      setTimeout(() => pollNow.current(), 700);
    } catch (e) {
      say((e as Error).message);
    } finally {
      setSending("");
    }
  };
  const stop = async () => {
    if (!confirm(t.chatStopConfirm)) return;
    try {
      await api(`/chat/${enc(name)}/interrupt`, "POST", {});
      say(t.chatStopSent, 2000);
      setTimeout(() => pollNow.current(), 700);
    } catch (e) {
      say((e as Error).message);
    }
  };
  // 📎: 올리고 경로를 입력칸 커서 자리에 넣는다(보내지는 않는다).
  const attach = async (files: FileList | null) => {
    if (!files?.length) return;
    try {
      const up = await uploadAll([...files], (msg) => say(msg, 0));
      const ins = up.map((u) => u.path).join(" ") + " ";
      const el = ta.current,
        s = el?.selectionStart ?? draft.length,
        e = el?.selectionEnd ?? draft.length;
      setDraft(
        draft.slice(0, s) +
          (s && !/\s$/.test(draft.slice(0, s)) ? " " : "") +
          ins +
          draft.slice(e),
      );
      say(t.chatUploadedPath, 2500);
      el?.focus();
    } catch (e) {
      say((e as Error).message);
    }
    if (fileIn.current) fileIn.current.value = "";
  };

  const ready = info?.chatReady;
  const shown = [...msgs, ...pending];
  // 작업 중 평소 보내기가 큐로 가는지. Codex는 작업 중 Enter가 곧 끼어들기다.
  const queues = !!info?.busy && info.app !== "codex";
  return (
    <div className={"chat-view" + (kbOpen ? " kb-open" : "")}>
      <header className="chat-head">
        <button
          className="icon-button"
          aria-label={t.sessionList}
          onClick={() => go("/term")}
        >
          <ArrowLeft size={20} />
        </button>
        <strong>{name}</strong>
        {info && info.app !== "shell" && (
          <span className={"chat-badge " + info.app}>
            {APP_NAME[info.app] || info.app}
          </span>
        )}
        <span className={"chat-state" + (info?.busy ? " busy" : "")}>
          {note ||
            (info
              ? info.busy
                ? t.chatBusy
                : t.chatIdle
              : error
                ? t.chatCantOpen
                : t.chatLoading)}
        </span>
        <button
          className="chat-switch"
          onClick={() => go("/term/" + enc(name))}
        >
          <SquareTerminal size={15} />
          {t.switchToTerm}
        </button>
      </header>
      <div className="chat-list" ref={list} onScroll={onScroll}>
        {error && <div className="error-banner">{error}</div>}
        {more.has && (
          <button
            className="chat-more"
            onClick={loadMore}
            disabled={loadingMore}
          >
            {loadingMore ? (
              <Loader2 className="spin" size={14} />
            ) : (
              t.chatLoadMore
            )}
          </button>
        )}
        {info && (!ready || !shown.length) && (
          <div className="chat-empty">
            <p>
              {!ready
                ? info.app === "shell"
                  ? t.chatNotAgent
                  : t.chatNoTranscript
                : t.chatNoMessages}
            </p>
            <button className="button" onClick={() => go("/term/" + enc(name))}>
              <SquareTerminal size={15} />
              {t.chatViewInTerm}
            </button>
          </div>
        )}
        {shown.map((m, i) => (
          <Bubble
            key={m.id}
            m={m}
            day={dayChanged(shown[i - 1], m)}
            lang={lang}
            t={t}
          />
        ))}
        {info?.busy && (
          <div className="chat-msg assistant">
            <div className="bubble typing" aria-label={t.chatTypingAria}>
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
      </div>
      {ready && (
        <form
          className="chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            ref={fileIn}
            type="file"
            multiple
            hidden
            onChange={(e) => attach(e.target.files)}
          />
          <button
            type="button"
            className="chat-icon"
            aria-label={t.attachFile}
            onClick={() => fileIn.current?.click()}
          >
            <Paperclip size={17} />
          </button>
          <textarea
            ref={ta}
            rows={1}
            value={draft}
            placeholder={t.chatPlaceholder(
              APP_NAME[info?.app || ""] || t.chatAgentDefault,
            )}
            enterKeyHint={touch ? "enter" : "send"}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // PC: Enter 전송, Shift+Enter 줄바꿈, Ctrl/Cmd+Enter 바로 보내기(작업 중일 때).
              // IME 조합 중 Enter는 글자 확정이라 보내지 않는다.
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                submit(!!info?.busy);
              } else if (!e.shiftKey && !touch) {
                e.preventDefault();
                submit();
              }
            }}
          />
          {info?.busy &&
            (draft.trim() ? (
              <button
                type="button"
                className="chat-now"
                aria-label={t.chatSteerAria}
                title={t.chatSteerTitle}
                disabled={!!sending}
                onClick={() => submit(true)}
              >
                {sending === "now" ? (
                  <Loader2 className="spin" size={15} />
                ) : (
                  <Zap size={15} fill="currentColor" />
                )}
                {t.chatSteer}
              </button>
            ) : (
              <button type="button" className="chat-stop" onClick={stop}>
                <Square size={11} fill="currentColor" />
                {t.chatStop}
              </button>
            ))}
          <button
            className="chat-send"
            aria-label={queues ? t.chatSendQueueAria : t.chatSend}
            title={queues ? t.chatSendQueueTitle : t.chatSend}
            disabled={!draft.trim() || !!sending}
          >
            {sending === "send" ? (
              <Loader2 className="spin" size={17} />
            ) : (
              <ArrowUp size={18} />
            )}
          </button>
        </form>
      )}
    </div>
  );
}

const day = (iso: string | null) => (iso ? new Date(iso).toDateString() : "");
const dayChanged = (prev: Msg | undefined, m: Msg) =>
  !!m.at && day(prev?.at ?? null) !== day(m.at);
const dayLabel = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleDateString(lang === "en" ? "en-US" : "ko-KR", {
    month: "long",
    day: "numeric",
    weekday: "short",
  });

function Bubble({
  m,
  day: showDay,
  lang,
  t,
}: {
  m: Msg;
  day: boolean;
  lang: Lang;
  t: Dict;
}) {
  const [open, setOpen] = useState(false);
  const blocks = useMemo(
    () => (m.role === "assistant" ? parse(m.text) : null),
    [m.text, m.role],
  );
  const extra = (m.notes?.length || 0) + (m.toolCount || 0);
  return (
    <>
      {showDay && m.at && (
        <div className="chat-day">{dayLabel(m.at, lang)}</div>
      )}
      <div
        className={
          "chat-msg " +
          m.role +
          (m.pending ? " pending" : "") +
          (m.steer ? " steer" : "")
        }
      >
        {m.role === "assistant" && extra > 0 && (
          <button
            className="chat-notes-toggle"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
          >
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            {[
              m.notes?.length ? t.chatNotesCount(m.notes.length) : "",
              m.toolCount ? t.chatToolsCount(m.toolCount) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </button>
        )}
        {open && !!m.notes?.length && (
          <div className="chat-notes">
            {m.notes.map((n, i) => (
              <div key={i} className="md">
                <Markdown blocks={parse(n)} />
              </div>
            ))}
          </div>
        )}
        <div className="bubble">
          {blocks ? (
            <div className="md">
              <Markdown blocks={blocks} />
            </div>
          ) : (
            <span className="plain">{m.text || (m.images ? "" : " ")}</span>
          )}
          {!!m.images && (
            <span className="chat-images">{t.chatImagesCount(m.images)}</span>
          )}
        </div>
        <time>
          {m.pending
            ? m.steer
              ? t.chatSendingSteer
              : t.chatSending
            : m.at
              ? hm(m.at)
              : ""}
        </time>
      </div>
    </>
  );
}

// 마크다운 구조 → React 요소. 글은 React가 이스케이프하므로 HTML로 해석되지 않는다.
function Inlines({ c }: { c: Inline[] }): ReactNode {
  return c.map((n, i) => {
    switch (n.t) {
      case "text":
        return <Fragment key={i}>{n.v}</Fragment>;
      case "br":
        return <br key={i} />;
      case "code":
        return <code key={i}>{n.v}</code>;
      case "strong":
        return (
          <strong key={i}>
            <Inlines c={n.c} />
          </strong>
        );
      case "em":
        return (
          <em key={i}>
            <Inlines c={n.c} />
          </em>
        );
      case "del":
        return (
          <del key={i}>
            <Inlines c={n.c} />
          </del>
        );
      case "link":
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer">
            <Inlines c={n.c} />
          </a>
        );
    }
  });
}

export function Markdown({ blocks }: { blocks: Block[] }): ReactNode {
  return blocks.map((b, i) => {
    switch (b.t) {
      case "p":
        return (
          <p key={i}>
            <Inlines c={b.c} />
          </p>
        );
      case "h": {
        const H = (["h3", "h3", "h4", "h5", "h6", "h6"] as const)[b.level - 1];
        return (
          <H key={i}>
            <Inlines c={b.c} />
          </H>
        );
      }
      case "code":
        return (
          <pre key={i} data-lang={b.lang || undefined}>
            <code>{b.v}</code>
          </pre>
        );
      case "hr":
        return <hr key={i} />;
      case "quote":
        return (
          <blockquote key={i}>
            <Markdown blocks={b.c} />
          </blockquote>
        );
      case "list": {
        const L = b.ordered ? "ol" : "ul";
        return (
          <L key={i} start={b.ordered && b.start !== 1 ? b.start : undefined}>
            {b.items.map((it, j) => (
              <li
                key={j}
                style={it.depth ? { marginLeft: it.depth * 16 } : undefined}
              >
                <Inlines c={it.c} />
              </li>
            ))}
          </L>
        );
      }
      case "table":
        return (
          <div key={i} className="md-table">
            <table>
              <thead>
                <tr>
                  {b.head.map((c, j) => (
                    <th
                      key={j}
                      style={
                        b.align[j] ? { textAlign: b.align[j]! } : undefined
                      }
                    >
                      <Inlines c={c} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, k) => (
                  <tr key={k}>
                    {r.map((c, j) => (
                      <td
                        key={j}
                        style={
                          b.align[j] ? { textAlign: b.align[j]! } : undefined
                        }
                      >
                        <Inlines c={c} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}
