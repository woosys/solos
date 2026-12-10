// 터미널. 호스트의 tmux 세션에 붙어 Claude Code·Codex·셸을 쓴다.
// 앱을 나갔다 오면 저절로 다시 붙는다(세션은 tmux가 유지한다).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import "@xterm/xterm/css/xterm.css";
import {
  ArrowLeft,
  ChevronRight,
  Copy,
  FileText,
  ClipboardPaste,
  Paperclip,
  RotateCw,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { Empty, PageHead } from "../components";
import { useApp } from "../context";
import { api } from "../lib";
import { findLine, unwrap } from "../termCopy";
import { isHangul, typed } from "../termInput";
import type { Upload } from "../types";
import { size, uploadAll } from "../upload";

type Session = {
  name: string;
  windows: number;
  attached: number;
  activity: string;
};
const link = (name: string) => "/term/" + encodeURIComponent(name);

export function TermPage({ name }: { name?: string }) {
  return name ? <TermView name={name} key={name} /> : <TermList />;
}

function TermList() {
  const { go, t } = useApp();
  const [list, setList] = useState<Session[] | null>(null),
    [error, setError] = useState(""),
    [name, setName] = useState("");
  const ago = (iso: string) => {
    const m = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return t.agoJustNow;
    if (m < 60) return t.agoMin(m);
    if (m < 1440) return t.agoHour(Math.floor(m / 60));
    return t.agoDay(Math.floor(m / 1440));
  };
  const load = () =>
    api("/term/sessions").then(
      (l) => {
        setList(l);
        setError("");
      },
      (e) => setError(e.message),
    );
  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const s = await api("/term/sessions", "POST", { name: name.trim() });
      go(link(s.name));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <PageHead title={t.terminal} sub={t.termSub} />
      {error && <div className="error-banner">{error}</div>}
      <form className="term-new" onSubmit={create}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t.newSessionPlaceholder}
          autoCapitalize="off"
          autoCorrect="off"
        />
        <button className="button" disabled={!name.trim()}>
          {t.create}
        </button>
      </form>
      {list && !list.length && (
        <Empty icon={SquareTerminal} title={t.noSessions} />
      )}
      {!!list?.length && (
        <div className="panel term-list">
          {list.map((s) => (
            <button key={s.name} onClick={() => go(link(s.name))}>
              <SquareTerminal size={16} />
              <strong>{s.name}</strong>
              {s.attached > 0 && (
                <span className="count">{t.attachedCount(s.attached)}</span>
              )}
              <time>{ago(s.activity)}</time>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      )}
      <Uploads ago={ago} />
    </>
  );
}

// 폰에서 올린 파일. 에이전트는 solos files나 경로로 읽는다.
function Uploads({ ago }: { ago: (iso: string) => string }) {
  const { t } = useApp();
  const [list, setList] = useState<Upload[] | null>(null),
    [msg, setMsg] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const load = () => api("/uploads").then(setList, (e) => setMsg(e.message));
  useEffect(() => {
    load();
  }, []);
  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    try {
      await uploadAll([...files], setMsg);
      setMsg(t.uploaded);
    } catch (e) {
      setMsg((e as Error).message);
    }
    if (input.current) input.current.value = "";
    load();
  };
  const copy = async (f: Upload) => {
    try {
      await navigator.clipboard.writeText(f.path);
      setMsg(t.pathCopied);
    } catch {
      setMsg(f.path);
    }
  };
  const remove = async (f: Upload) => {
    if (!confirm(t.confirmDeleteFile(f.name))) return;
    await api("/uploads/" + encodeURIComponent(f.name), "DELETE").catch((e) =>
      setMsg(e.message),
    );
    load();
  };
  return (
    <section className="section uploads">
      <header>
        <h2>{t.uploadsTitle}</h2>
        {!!list?.length && <span className="count">{list.length}</span>}
        <button className="text-button" onClick={() => input.current?.click()}>
          <Paperclip size={14} />
          {t.uploadBtn}
        </button>
      </header>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => pick(e.target.files)}
      />
      {msg && <p className="uploads-note">{msg}</p>}
      {list && !list.length && <p className="uploads-note">{t.uploadsEmpty}</p>}
      {!!list?.length && (
        <div className="rows">
          {list.map((f) => (
            <div className="upload-row" key={f.name}>
              <a
                href={"/api/uploads/" + encodeURIComponent(f.name)}
                target="_blank"
                rel="noopener"
              >
                <FileText size={15} />
                <span>{f.name}</span>
              </a>
              <small>
                {size(f.size)} · {ago(f.created_at)}
              </small>
              <button
                className="icon-button"
                aria-label={t.copyPath}
                onClick={() => copy(f)}
              >
                <Copy size={15} />
              </button>
              <button
                className="icon-button"
                aria-label={t.delete}
                onClick={() => remove(f)}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const arrow = (t: Terminal, c: string) =>
  (t.modes.applicationCursorKeysMode ? "\x1bO" : "\x1b[") + c;
const KEYS: [string, string | ((t: Terminal) => string)][] = [
  ["Esc", "\x1b"],
  ["Tab", "\t"],
  ["⇧Tab", "\x1b[Z"],
  ["^C", "\x03"],
  ["^B", "\x02"], // tmux prefix
  ["↑", (t) => arrow(t, "A")],
  ["↓", (t) => arrow(t, "B")],
  ["←", (t) => arrow(t, "D")],
  ["→", (t) => arrow(t, "C")],
  ["⏎", "\r"],
];
const FONT_KEY = "solos.termFont";
const JOIN_KEY = "solos.copyJoin";
type Shot = { text: string; cols: number; app: string; row: string | null };
type State = "connecting" | "open" | "retry" | "detached" | "gone";

function TermView({ name }: { name: string }) {
  const { go, t } = useApp();
  const box = useRef<HTMLDivElement>(null),
    ime = useRef<HTMLTextAreaElement>(null),
    resetIme = useRef<() => void>(() => {}),
    termRef = useRef<Terminal | null>(null),
    fitRef = useRef<FitAddon | null>(null),
    wsRef = useRef<WebSocket | null>(null),
    connectRef = useRef<() => void>(() => {}),
    openCopyRef = useRef<(row: string | null) => void>(() => {});
  const [state, setState] = useState<State>("connecting"),
    [note, setNote] = useState(""),
    [shot, setShot] = useState<Shot | null>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const send = (d: string) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ t: "in", d }));
  };

  useEffect(() => {
    const small = matchMedia("(max-width: 900px)").matches;
    const term = new Terminal({
      fontSize: Number(localStorage.getItem(FONT_KEY)) || (small ? 12 : 14),
      fontFamily:
        '"SF Mono", Menlo, "D2Coding", "Noto Sans Mono CJK KR", monospace',
      allowProposedApi: true,
      scrollback: 2000,
      theme: { background: "#1d1e1b", foreground: "#e8e6df" },
    });
    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    term.open(box.current!);
    fit.fit();
    termRef.current = term;
    term.onData(send);
    term.onResize(({ cols, rows }) => {
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ t: "resize", cols, rows }));
    });

    let alive = true,
      tries = 0,
      timer = 0,
      hiddenAt = 0,
      stopped = false; // 끝났거나 직접 떨어졌으면 저절로 다시 붙지 않는다
    // 지금 소켓을 조용히 버린다(onclose가 다시 연결하지 않게).
    const drop = () => {
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
    };
    const connect = () => {
      clearTimeout(timer);
      if (!alive) return;
      drop();
      stopped = false;
      setState(tries ? "retry" : "connecting");
      const ws = new WebSocket(
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/term/ws?session=${encodeURIComponent(name)}&cols=${term.cols}&rows=${term.rows}`,
      );
      wsRef.current = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        tries = 0;
        term.reset(); // tmux가 붙으면서 화면 전체를 다시 그린다
        setState("open");
      };
      ws.onmessage = (e) => term.write(e.data);
      ws.onclose = async (e) => {
        if (wsRef.current !== ws || !alive) return;
        wsRef.current = null;
        // 세션이 없어졌으면 그만. tmux에서 직접 떨어졌으면(prefix d) 버튼으로만 다시 붙는다.
        if (e.reason === "exit" || !opened) {
          const exists = await api("/term/sessions").then(
            (l: Session[]) => l.some((s) => s.name === name),
            () => true,
          );
          if (!alive) return;
          if (!exists) return ((stopped = true), setState("gone"));
          if (e.reason === "exit")
            return ((stopped = true), setState("detached"));
        }
        tries++;
        setState("retry");
        if (document.visibilityState === "visible")
          timer = window.setTimeout(connect, Math.min(8000, 500 * 2 ** tries));
      };
    };
    connectRef.current = () => {
      tries = 0;
      connect();
    };
    // 앱으로 돌아오면 바로 다시 붙는다. 잠깐 사이에도 연결이 죽어 있을 수 있어 새로 연다.
    const onVisible = () => {
      if (document.visibilityState === "hidden")
        return void (hiddenAt = Date.now());
      if (stopped) return;
      const ws = wsRef.current;
      if (
        !ws ||
        ws.readyState !== WebSocket.OPEN ||
        Date.now() - hiddenAt > 5000
      ) {
        tries = 0;
        connect();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    // 화면 크기: 키보드가 올라오면 보이는 영역(visualViewport)에 맞춘다.
    const vv = window.visualViewport;
    const onViewport = () => {
      const r = document.documentElement.style;
      r.setProperty("--vvh", (vv?.height || innerHeight) + "px");
      r.setProperty("--vvt", (vv?.offsetTop || 0) + "px");
    };
    onViewport();
    vv?.addEventListener("resize", onViewport);
    vv?.addEventListener("scroll", onViewport);
    const ro = new ResizeObserver(() => fit.fit());
    ro.observe(box.current!);

    // 위아래로 밀면 tmux 스크롤(마우스 휠)로 보낸다. 가만히 꾹 누르면 복사 화면을 연다.
    const el = box.current!;
    let y0 = 0,
      acc = 0,
      moved = 0,
      press = 0,
      pressed = false;
    // 누른 곳의 화면 줄 글자. 빈 줄이면 가까운 글자 있는 줄.
    const rowAt = (y: number) => {
      const r = el.querySelector(".xterm-screen")!.getBoundingClientRect();
      const at = Math.floor(((y - r.top) / r.height) * term.rows);
      const buf = term.buffer.active;
      for (let d = 0; d < term.rows; d++)
        for (const i of [at - d, at + d]) {
          if (i < 0 || i >= term.rows) continue;
          const s = buf.getLine(buf.viewportY + i)?.translateToString(true);
          if (s?.trim()) return s;
        }
      return null;
    };
    const onStart = (e: TouchEvent) => {
      y0 = e.touches[0].clientY;
      acc = moved = 0;
      pressed = false;
      clearTimeout(press);
      if (e.touches.length !== 1) return;
      const y = y0;
      press = window.setTimeout(() => {
        if (moved > 8) return;
        pressed = true;
        openCopyRef.current(rowAt(y));
      }, 500);
    };
    const onMove = (e: TouchEvent) => {
      if (pressed) return void e.preventDefault(); // 복사 화면을 연 뒤엔 밑의 터미널을 넘기지 않는다
      const y = e.touches[0].clientY;
      acc += y - y0;
      moved += Math.abs(y - y0);
      y0 = y;
      if (moved > 8) clearTimeout(press);
      e.preventDefault();
      e.stopPropagation();
      for (; Math.abs(acc) >= 16; acc -= Math.sign(acc) * 16) {
        const up = acc > 0;
        if (term.modes.mouseTrackingMode !== "none")
          send(
            `\x1b[<${up ? 64 : 65};${Math.ceil(term.cols / 2)};${Math.ceil(term.rows / 2)}M`,
          );
        else term.scrollLines(up ? -1 : 1);
      }
    };
    el.addEventListener("touchstart", onStart, {
      passive: true,
      capture: true,
    });
    el.addEventListener("touchmove", onMove, { passive: false, capture: true });

    // 휴대폰에서 터미널을 누르면 우리 입력칸이 글자를 받는다. xterm 입력칸은 글자를 받자마자
    // 비워서 아이폰 한글이 앞 글자를 고쳐 조합하지 못하고 ㅇㅗ처럼 쪼개진다.
    const ta = ime.current!;
    const SENT = "\u200b"; // 빈 칸에서 지우기를 눌러도 알 수 있게 늘 한 글자를 남겨 둔다
    let last = SENT;
    const reset = () => {
      ta.value = last = SENT;
    };
    resetIme.current = reset;
    reset();
    const onInput = () => {
      const v = ta.value;
      const d = typed(last, v);
      if (d) send(d);
      last = v;
      // 한글 조합이 이어질 수 있을 때만 남겨 두고, 아니면 비운다.
      const tail = Array.from(v).pop();
      if (!v.startsWith(SENT) || !tail || !isHangul(tail) || v.length > 100)
        reset();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const keys: Record<string, string> = {
        Enter: "\r",
        Tab: "\t",
        Escape: "\x1b",
        ArrowUp: arrow(term, "A"),
        ArrowDown: arrow(term, "B"),
        ArrowRight: arrow(term, "C"),
        ArrowLeft: arrow(term, "D"),
      };
      const seq =
        e.ctrlKey && /^[a-z]$/i.test(e.key)
          ? String.fromCharCode(e.key.toUpperCase().charCodeAt(0) - 64)
          : keys[e.key];
      if (!seq) return;
      e.preventDefault();
      send(seq);
      reset();
    };
    const onTap = (e: TouchEvent) => {
      clearTimeout(press);
      if (pressed) return void e.preventDefault(); // 꾹 눌러 복사 화면을 열었다
      if (moved > 8) return;
      e.preventDefault(); // xterm이 자기 입력칸에 포커스를 주지 않게
      ta.focus({ preventScroll: true });
    };
    const toIme = () => ta.focus({ preventScroll: true });
    const touch = matchMedia("(pointer: coarse)").matches;
    ta.addEventListener("input", onInput);
    ta.addEventListener("keydown", onKey);
    ta.addEventListener("blur", reset);
    // 붙여넣기는 한 번에 보낸다(줄바꿈이 Enter로 바뀌어 한 줄씩 실행되지 않게).
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain");
      if (!text) return;
      e.preventDefault();
      reset();
      term.paste(text);
    };
    ta.addEventListener("paste", onPaste);
    if (touch) {
      el.addEventListener("touchend", onTap, { passive: false, capture: true });
      term.textarea?.setAttribute("inputmode", "none");
      term.textarea?.addEventListener("focus", toIme);
    }

    connect();
    return () => {
      alive = false;
      clearTimeout(timer);
      clearTimeout(press);
      drop();
      document.removeEventListener("visibilitychange", onVisible);
      vv?.removeEventListener("resize", onViewport);
      vv?.removeEventListener("scroll", onViewport);
      ro.disconnect();
      ta.removeEventListener("input", onInput);
      ta.removeEventListener("keydown", onKey);
      ta.removeEventListener("blur", reset);
      ta.removeEventListener("paste", onPaste);
      el.removeEventListener("touchend", onTap, { capture: true });
      term.dispose();
      termRef.current = null;
    };
  }, [name]);

  // 📎: 올리고 경로를 입력줄에 붙여 넣는다(Enter는 안 친다).
  const attach = async (files: FileList | null) => {
    if (!files?.length) return;
    try {
      const up = await uploadAll([...files], setNote);
      resetIme.current();
      termRef.current?.paste(up.map((u) => u.path).join(" ") + " ");
      setNote("");
    } catch (e) {
      setNote((e as Error).message);
      setTimeout(() => setNote(""), 4000);
    }
    if (fileIn.current) fileIn.current.value = "";
  };
  // 복사 화면(터미널을 꾹 눌러 연다). 지금 tmux 화면 글자를 받아 아이폰 기본 선택으로 고르게 한다.
  const openCopy = async (row: string | null) => {
    ime.current?.blur(); // 키보드를 내린다
    try {
      const r = await api("/term/capture?session=" + encodeURIComponent(name));
      setShot({ ...r, row });
    } catch (e) {
      setNote((e as Error).message);
      setTimeout(() => setNote(""), 4000);
    }
  };
  openCopyRef.current = openCopy;
  // 붙여넣기 버튼. 아이폰은 한 번 더 "붙여넣기"를 눌러 허락받는다.
  // 글자 크기 A−·A+. 기기마다 기억한다. 줄 길이가 바뀌면 tmux에도 알린다(onResize).
  const zoom = (d: number) => {
    const term = termRef.current;
    if (!term) return;
    const n = Math.min(20, Math.max(9, (term.options.fontSize || 12) + d));
    term.options.fontSize = n;
    fitRef.current?.fit();
    localStorage.setItem(FONT_KEY, String(n));
    setNote(t.fontNote(n, term.cols));
    setTimeout(() => setNote(""), 1500);
  };
  const pasteClip = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip) return;
      resetIme.current();
      termRef.current?.paste(clip);
    } catch {
      setNote(t.pasteFailed);
      setTimeout(() => setNote(""), 4000);
    }
  };
  const key = (k: string | ((t: Terminal) => string)) => {
    const term = termRef.current;
    resetIme.current();
    if (term) send(typeof k === "string" ? k : k(term));
  };
  return (
    <div className="term-view">
      <header className="term-head">
        <button
          className="icon-button"
          aria-label={t.sessionList}
          onClick={() => go("/term")}
        >
          <ArrowLeft size={20} />
        </button>
        <strong>{name}</strong>
        {note ? (
          <span className="term-state">{note}</span>
        ) : (
          <span className={"term-state " + state}>{t.termStates[state]}</span>
        )}
        {state !== "open" && state !== "connecting" && state !== "gone" && (
          <button
            className="icon-button"
            aria-label={t.reattach}
            onClick={() => connectRef.current()}
          >
            <RotateCw size={18} />
          </button>
        )}
      </header>
      <div className="term-box" ref={box} />
      <textarea
        className="term-ime"
        ref={ime}
        aria-label={t.termInputAria}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="enter"
      />
      <input
        ref={fileIn}
        type="file"
        multiple
        hidden
        onChange={(e) => attach(e.target.files)}
      />
      <div className="term-keys">
        <button
          aria-label={t.attachFile}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => fileIn.current?.click()}
        >
          <Paperclip size={15} />
        </button>
        <button
          aria-label={t.paste}
          onPointerDown={(e) => e.preventDefault()}
          onClick={pasteClip}
        >
          <ClipboardPaste size={15} />
        </button>
        <button
          aria-label={t.fontSmaller}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => zoom(-1)}
        >
          A−
        </button>
        <button
          aria-label={t.fontLarger}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => zoom(1)}
        >
          A+
        </button>
        {KEYS.map(([label, k]) => (
          <button
            key={label}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => key(k)}
          >
            {label}
          </button>
        ))}
      </div>
      {shot && <CopyView shot={shot} onClose={() => setShot(null)} />}
    </div>
  );
}

// 터미널 글자를 일반 글자로 보여 준다. 꾹 눌러 드래그하면 아이폰 기본 선택·복사가 된다.
function CopyView({ shot, onClose }: { shot: Shot; onClose: () => void }) {
  const { t } = useApp();
  const [join, setJoin] = useState(() => {
    try {
      return localStorage.getItem(JOIN_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const lines = useMemo(
    () =>
      (join ? unwrap(shot.text, shot.cols, shot.app) : shot.text).split("\n"),
    [shot, join],
  );
  const hit = findLine(lines, shot.row);
  const body = useRef<HTMLPreElement>(null),
    mark = useRef<HTMLSpanElement>(null);
  // 누른 줄로 맞추고, 없으면 맨 아래(가장 최근)를 보여 준다.
  useLayoutEffect(() => {
    if (mark.current) mark.current.scrollIntoView({ block: "center" });
    else if (body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [lines, hit]);
  const toggle = () => {
    setJoin(!join);
    try {
      localStorage.setItem(JOIN_KEY, join ? "0" : "1");
    } catch {}
  };
  return (
    <div className="copy-view">
      <header className="term-head">
        <button
          className="icon-button"
          aria-label={t.close}
          onClick={onClose}
        >
          <X size={20} />
        </button>
        <strong>{t.copyTitle}</strong>
        <span className="term-state">{t.copyHint}</span>
        <button
          className={"copy-join" + (join ? " on" : "")}
          aria-pressed={join}
          onClick={toggle}
        >
          {t.copyJoin}
        </button>
      </header>
      <pre className="copy-text" ref={body}>
        {hit < 0 ? (
          lines.join("\n")
        ) : (
          <>
            {lines.slice(0, hit).join("\n") + (hit ? "\n" : "")}
            <span className="hit" ref={mark}>
              {lines[hit]}
            </span>
            {hit < lines.length - 1 && "\n" + lines.slice(hit + 1).join("\n")}
          </>
        )}
      </pre>
    </div>
  );
}
