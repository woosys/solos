import { useEffect, useState } from "react";
import {
  Bell,
  BellOff,
  CalendarSync,
  Database,
  Download,
  Send,
} from "lucide-react";
import { PageHead } from "../components";
import { useApp } from "../context";
import { api } from "../lib";

type Gcal = {
  connected: boolean;
  enabled: boolean;
  since: string;
  calendarLabel?: string;
  pending: null | { side: "pull" | "push"; items: { title: string }[] };
  last: null | {
    at: string;
    error?: string;
    pull?: Record<string, any>;
    push?: Record<string, number>;
  };
};
type Dry = {
  events: number;
  pull: {
    create: number;
    update: number;
    remove: number;
    skipped: Record<string, number>;
    conflicts: number;
  };
  push: { insert: number; patch: number; remove: number };
  colors: Record<string, number>;
  samples: { title: string; start: string; colorId: string | null }[];
  removals: { title: string }[];
};
const SKIP: Record<string, string> = {
  recurring: "반복 일정",
  old: "1년 넘은 일정",
  special: "Gmail 자동 일정 등",
};

type Push = { morning: string; devices: number; key: string };
const toKey = (b64: string) => {
  const s = atob(
    (b64 + "=".repeat((4 - (b64.length % 4)) % 4))
      .replace(/-/g, "+")
      .replace(/_/g, "/"),
  );
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const supported =
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;
const ios = /iPhone|iPad/.test(navigator.userAgent);

function Notifications() {
  const { mutate } = useApp();
  const [push, setPush] = useState<Push | null>(null),
    [sub, setSub] = useState<PushSubscription | null>(null),
    [morning, setMorning] = useState(""),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState("");
  useEffect(() => {
    api("/push").then((p) => {
      setPush(p);
      setMorning(p.morning);
    });
    if (supported)
      navigator.serviceWorker.ready
        .then((r) => r.pushManager.getSubscription())
        .then(setSub);
  }, []);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg("");
    try {
      await fn();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const on = () =>
    run(async () => {
      if ((await Notification.requestPermission()) !== "granted")
        throw new Error("알림 권한이 꺼져 있어요. 기기 설정에서 켜 주세요.");
      const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: toKey(push!.key),
      });
      setPush(await api("/push/subscribe", "POST", s.toJSON()));
      setSub(s);
      setMsg("이 기기에서 알림을 받아요.");
    });
  const off = () =>
    run(async () => {
      if (!sub) return;
      await sub.unsubscribe();
      setPush(
        await api("/push/unsubscribe", "POST", { endpoint: sub.endpoint }),
      );
      setSub(null);
      setMsg("이 기기 알림을 껐어요.");
    });
  return (
    <section className="panel settings">
      <h2>
        <Bell size={17} /> 알림
      </h2>
      <p>
        아침에 오늘 요약(밀린 것·오늘 할 일·일정·확인할 것)과 1주 뒤 마감을 한
        번에 보내요. 등록된 기기 {push?.devices ?? "…"}대.
      </p>
      {!supported ? (
        <p className="subtle">
          {ios
            ? "아이폰은 사파리 공유 → 홈 화면에 추가한 solos 앱에서 켤 수 있어요."
            : "이 브라우저는 웹 푸시를 지원하지 않아요."}
        </p>
      ) : (
        <div className="settings-row">
          {sub ? (
            <button className="button" disabled={busy} onClick={off}>
              <BellOff size={15} />이 기기 알림 끄기
            </button>
          ) : (
            <button
              className="button primary"
              disabled={busy || !push}
              onClick={on}
            >
              <Bell size={15} />이 기기 알림 켜기
            </button>
          )}
          <button
            className="button"
            disabled={busy || !push?.devices}
            onClick={() =>
              run(async () => {
                const r = await api("/push/test", "POST");
                setMsg(`시험 알림을 ${r.sent}대에 보냈어요.`);
              })
            }
          >
            <Send size={15} />
            시험 알림
          </button>
        </div>
      )}
      <form
        className="settings-row"
        onSubmit={(e) => {
          e.preventDefault();
          mutate("/push", "PATCH", { morning }, "아침 알림 시각을 바꿨어요.")
            .then(setPush)
            .catch(() => {});
        }}
      >
        <label>
          아침 알림 시각{" "}
          <input
            type="time"
            value={morning}
            required
            onChange={(e) => setMorning(e.target.value)}
          />
        </label>
        <button
          className="button small"
          disabled={!push || morning === push.morning}
        >
          저장
        </button>
      </form>
      {msg && <p className="subtle">{msg}</p>}
    </section>
  );
}

function GoogleCalendar() {
  const { data, info, mutate } = useApp();
  const [st, setSt] = useState<Gcal | null>(null),
    [dry, setDry] = useState<Dry | null>(null),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState("");
  const local = ["127.0.0.1", "localhost"].includes(location.hostname);
  useEffect(() => {
    api("/gcal")
      .then(setSt)
      .catch((e) => setErr(e.message));
  }, []);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const area = (c: string) =>
    data.areas.find((a) => a.gcal_color_id === c)?.name;
  const syncNow = (confirm?: string) =>
    run(async () =>
      setSt(
        await mutate("/gcal/sync", "POST", { confirm }, "캘린더와 맞췄어요."),
      ),
    );
  if (!st) return null;
  return (
    <section className="panel settings">
      <h2>
        <CalendarSync size={17} /> 구글 캘린더
        {st.calendarLabel ? ` (${st.calendarLabel})` : ""}
      </h2>
      <p>
        날짜가 있는 일정·할 일을 양쪽에서 같이 고치고 지워요. 5분마다 맞추고,
        solos에서 바꾸면 10초 뒤 바로 보내요.
      </p>
      {!st.connected ? (
        <>
          <p className="subtle">
            {local
              ? "구글 로그인 후 이 컴퓨터(127.0.0.1)로 돌아와서 연결돼요."
              : `연결은 서버 PC의 브라우저에서 http://127.0.0.1:${info.port} 로 열어서 해 주세요.`}
          </p>
          <div className="settings-row">
            <button
              className="button primary"
              disabled={busy || !local}
              onClick={() =>
                run(
                  async () =>
                    void (location.href = (await api("/gcal/auth")).url),
                )
              }
            >
              구글 계정 연결
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="subtle">
            {st.enabled ? "켜짐" : "연결됨 · 꺼짐"}
            {st.last &&
              ` · 마지막 ${new Date(st.last.at).toLocaleString("ko-KR")}${st.last.error ? ` · 오류: ${st.last.error}` : ""}`}
          </p>
          {st.pending && (
            <div className="warn-box">
              <strong>
                {st.pending.side === "pull" ? "구글 캘린더에서" : "solos에서"}{" "}
                {st.pending.items.length}개가 한 번에 지워져서 멈췄어요.
              </strong>
              <ul>
                {st.pending.items.slice(0, 10).map((x, i) => (
                  <li key={i}>{x.title}</li>
                ))}
                {st.pending.items.length > 10 && (
                  <li>…외 {st.pending.items.length - 10}개</li>
                )}
              </ul>
              <div className="settings-row">
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => syncNow("reject")}
                >
                  지우지 않고 되살리기
                </button>
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() => syncNow("accept")}
                >
                  지우기 진행
                </button>
              </div>
            </div>
          )}
          <div className="settings-row">
            {!st.enabled && (
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  run(async () => setDry(await api("/gcal/dry-run", "POST")))
                }
              >
                시험 실행 (읽기만)
              </button>
            )}
            {!st.enabled ? (
              <button
                className="button primary"
                disabled={busy || !dry}
                title={
                  dry ? "" : "먼저 시험 실행으로 바뀔 내용을 확인해 주세요."
                }
                onClick={() =>
                  run(async () => {
                    await api("/gcal/enable", "POST", { on: true });
                    setSt(
                      await mutate(
                        "/gcal/sync",
                        "POST",
                        {},
                        "캘린더 동기화를 켰어요.",
                      ),
                    );
                    setDry(null);
                  })
                }
              >
                동기화 켜기
              </button>
            ) : (
              <>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => syncNow()}
                >
                  지금 맞추기
                </button>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    run(async () =>
                      setSt(await api("/gcal/enable", "POST", { on: false })),
                    )
                  }
                >
                  끄기
                </button>
              </>
            )}
          </div>
          {dry && (
            <div className="dry">
              <p>
                구글 일정 {dry.events}개 중{" "}
                <b>{dry.pull.create}개를 solos로 가져와요</b>
                {dry.pull.update ? `, ${dry.pull.update}개 고침` : ""}
                {dry.pull.remove ? `, ${dry.pull.remove}개 지움` : ""}. solos →
                구글: 만들기 {dry.push.insert} · 고치기 {dry.push.patch} ·
                지우기 {dry.push.remove}.
              </p>
              {Object.keys(dry.pull.skipped).length > 0 && (
                <p className="subtle">
                  건너뜀:{" "}
                  {Object.entries(dry.pull.skipped)
                    .map(([k, n]) => `${SKIP[k] || k} ${n}`)
                    .join(" · ")}{" "}
                  ({st.since} 이후 일정만)
                </p>
              )}
              <p className="subtle">
                색별:{" "}
                {Object.entries(dry.colors)
                  .map(
                    ([c, n]) =>
                      `${c === "없음" ? "색 없음(분류 안 됨)" : area(c) || "색 " + c} ${n}`,
                  )
                  .join(" · ")}
              </p>
              <ul>
                {dry.samples.map((x, i) => (
                  <li key={i}>
                    {x.start?.slice(0, 10)} {x.title}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {err && <p className="form-error">{err}</p>}
    </section>
  );
}

export function SettingsPage() {
  const { info } = useApp();
  return (
    <>
      <PageHead title="설정" />
      <Notifications />
      <GoogleCalendar />
      <section className="panel settings">
        <h2>
          <Database size={17} /> 기준 저장소
        </h2>
        <p>모든 항목은 이 PC의 로컬 SQLite DB 한 곳에 저장돼요.</p>
        <code>{info.dbPath}</code>
        <a className="button" href="/api/backup">
          <Download size={15} />
          전체 DB 백업 받기
        </a>
      </section>
    </>
  );
}
