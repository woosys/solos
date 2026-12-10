import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bell,
  BellOff,
  CalendarSync,
  Check,
  Database,
  Download,
  Globe,
  Pencil,
  Plus,
  Send,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { PageHead } from "../components";
import { useApp } from "../context";
import { AREA_PALETTE } from "../i18n";
import { api } from "../lib";
import type { Area } from "../types";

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

function Language() {
  const { lang, setLang, t } = useApp();
  return (
    <section className="panel settings">
      <h2>
        <Globe size={17} /> {t.langTitle}
      </h2>
      <p>{t.langDesc}</p>
      <div className="segmented lang-switch" role="radiogroup" aria-label={t.langTitle}>
        <button
          type="button"
          role="radio"
          aria-checked={lang === "ko"}
          className={lang === "ko" ? "on" : ""}
          onClick={() => setLang("ko")}
        >
          한국어
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={lang === "en"}
          className={lang === "en" ? "on" : ""}
          onClick={() => setLang("en")}
        >
          English
        </button>
      </div>
    </section>
  );
}

function Notifications() {
  const { mutate, t } = useApp();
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
        throw new Error(t.notifDenied);
      const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: toKey(push!.key),
      });
      setPush(await api("/push/subscribe", "POST", s.toJSON()));
      setSub(s);
      setMsg(t.notifEnabled);
    });
  const off = () =>
    run(async () => {
      if (!sub) return;
      await sub.unsubscribe();
      setPush(
        await api("/push/unsubscribe", "POST", { endpoint: sub.endpoint }),
      );
      setSub(null);
      setMsg(t.notifDisabled);
    });
  return (
    <section className="panel settings">
      <h2>
        <Bell size={17} /> {t.notifTitle}
      </h2>
      <p>{t.notifDesc(push?.devices ?? "…")}</p>
      {!supported ? (
        <p className="subtle">{ios ? t.notifIosHint : t.notifUnsupported}</p>
      ) : (
        <div className="settings-row">
          {sub ? (
            <button className="button" disabled={busy} onClick={off}>
              <BellOff size={15} />
              {t.notifTurnOff}
            </button>
          ) : (
            <button
              className="button primary"
              disabled={busy || !push}
              onClick={on}
            >
              <Bell size={15} />
              {t.notifTurnOn}
            </button>
          )}
          <button
            className="button"
            disabled={busy || !push?.devices}
            onClick={() =>
              run(async () => {
                const r = await api("/push/test", "POST");
                setMsg(t.notifTestSent(r.sent));
              })
            }
          >
            <Send size={15} />
            {t.notifTest}
          </button>
        </div>
      )}
      <form
        className="settings-row"
        onSubmit={(e) => {
          e.preventDefault();
          mutate("/push", "PATCH", { morning }, t.morningSaved)
            .then(setPush)
            .catch(() => {});
        }}
      >
        <label>
          {t.morningTime}{" "}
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
          {t.save}
        </button>
      </form>
      {msg && <p className="subtle">{msg}</p>}
    </section>
  );
}

function GoogleCalendar() {
  const { data, info, lang, t, areaName, mutate } = useApp();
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
  const area = (c: string) => {
    const found = data.areas.find((a) => a.gcal_color_id === c);
    return found ? areaName(found) : undefined;
  };
  const syncNow = (confirm?: string) =>
    run(async () =>
      setSt(
        await mutate("/gcal/sync", "POST", { confirm }, t.gcalSyncedToast),
      ),
    );
  if (!st) return null;
  return (
    <section className="panel settings">
      <h2>
        <CalendarSync size={17} /> {t.gcalTitle}
        {st.calendarLabel ? ` (${st.calendarLabel})` : ""}
      </h2>
      <p>{t.gcalDesc}</p>
      {!st.connected ? (
        <>
          <p className="subtle">
            {local ? t.gcalLocalHint : t.gcalRemoteHint(info.port)}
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
              {t.gcalConnect}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="subtle">
            {st.enabled ? t.gcalOn : t.gcalConnectedOff}
            {st.last &&
              ` · ${t.gcalLast} ${new Date(st.last.at).toLocaleString(lang === "en" ? "en-US" : "ko-KR")}${st.last.error ? ` · ${t.gcalError}: ${st.last.error}` : ""}`}
          </p>
          {st.pending && (
            <div className="warn-box">
              <strong>
                {t.gcalPausedTitle(st.pending.side, st.pending.items.length)}
              </strong>
              <ul>
                {st.pending.items.slice(0, 10).map((x, i) => (
                  <li key={i}>{x.title}</li>
                ))}
                {st.pending.items.length > 10 && (
                  <li>{t.gcalMoreItems(st.pending.items.length - 10)}</li>
                )}
              </ul>
              <div className="settings-row">
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => syncNow("reject")}
                >
                  {t.gcalReject}
                </button>
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() => syncNow("accept")}
                >
                  {t.gcalAccept}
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
                {t.gcalDryRun}
              </button>
            )}
            {!st.enabled ? (
              <button
                className="button primary"
                disabled={busy || !dry}
                title={dry ? "" : t.gcalEnableHint}
                onClick={() =>
                  run(async () => {
                    await api("/gcal/enable", "POST", { on: true });
                    setSt(
                      await mutate(
                        "/gcal/sync",
                        "POST",
                        {},
                        t.gcalEnabledToast,
                      ),
                    );
                    setDry(null);
                  })
                }
              >
                {t.gcalEnable}
              </button>
            ) : (
              <>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => syncNow()}
                >
                  {t.gcalSyncNow}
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
                  {t.gcalTurnOff}
                </button>
              </>
            )}
          </div>
          {dry && (
            <div className="dry">
              <p>
                {t.gcalDrySummary(
                  dry.events,
                  dry.pull.create,
                  dry.pull.update,
                  dry.pull.remove,
                  dry.push.insert,
                  dry.push.patch,
                  dry.push.remove,
                )}
              </p>
              {Object.keys(dry.pull.skipped).length > 0 && (
                <p className="subtle">
                  {t.gcalSkipped}:{" "}
                  {Object.entries(dry.pull.skipped)
                    .map(([k, n]) => `${t.gcalSkipMap[k] || k} ${n}`)
                    .join(" · ")}{" "}
                  {t.gcalSince(st.since)}
                </p>
              )}
              <p className="subtle">
                {t.gcalByColor}:{" "}
                {Object.entries(dry.colors)
                  .map(
                    ([c, n]) =>
                      `${c === "없음" ? t.gcalNoColor : area(c) || t.gcalColorN(c)} ${n}`,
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

function Categories() {
  const { data, lang, t, areaName, mutate } = useApp();
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState("#7986CB");
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(AREA_PALETTE[8].hex);
  const [busy, setBusy] = useState(false);

  const startEdit = (a: Area) => {
    setEditing(a.id);
    setEditName(areaName(a));
    setEditColor(a.color.toUpperCase());
    setConfirmDel(null);
  };

  const saveEdit = async (a: Area) => {
    const trimmed = editName.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await mutate(
        `/areas/${a.id}`,
        "PATCH",
        { name: trimmed, color: editColor },
        t.catSaved,
      );
      setEditing(null);
    } catch {
    } finally {
      setBusy(false);
    }
  };

  const move = async (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= data.areas.length) return;
    const ids = data.areas.map((a) => a.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    setBusy(true);
    try {
      await mutate("/areas/reorder", "POST", { ids }, t.catReordered);
    } catch {
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a: Area) => {
    if (confirmDel !== a.id) return setConfirmDel(a.id);
    setBusy(true);
    try {
      await mutate(`/areas/${a.id}`, "DELETE", undefined, t.catDeleted);
      setConfirmDel(null);
      if (editing === a.id) setEditing(null);
    } catch {
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await mutate(
        "/areas",
        "POST",
        { name: trimmed, color: newColor },
        t.catAdded,
      );
      setNewName("");
    } catch {
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel settings">
      <h2>
        <Tag size={17} /> {t.categories}
      </h2>
      <p>{t.catDesc}</p>
      <div className="area-manage">
        {data.areas.map((a, idx) =>
          editing === a.id ? (
            <div key={a.id} className="area-edit-box">
              <div className="area-edit-top">
                <i className="dot" style={{ background: editColor }} />
                <input
                  value={editName}
                  maxLength={40}
                  autoFocus
                  onChange={(e) => setEditName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") saveEdit(a);
                    if (e.key === "Escape") setEditing(null);
                  }}
                />
                <button
                  type="button"
                  className="button small primary"
                  disabled={busy || !editName.trim()}
                  onClick={() => saveEdit(a)}
                >
                  <Check size={14} /> {t.save}
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t.cancel}
                  onClick={() => setEditing(null)}
                >
                  <X size={15} />
                </button>
              </div>
              <div
                className="swatch-row"
                role="radiogroup"
                aria-label={t.catColorPick}
              >
                {AREA_PALETTE.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={"swatch" + (editColor === c.hex ? " on" : "")}
                    style={{ background: c.hex }}
                    title={c[lang]}
                    aria-label={c[lang]}
                    aria-checked={editColor === c.hex}
                    role="radio"
                    onClick={() => setEditColor(c.hex)}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div key={a.id} className="area-manage-row">
              <i className="dot" style={{ background: a.color }} />
              <span className="area-manage-name">{areaName(a)}</span>
              <div className="area-manage-actions">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t.catMoveUp}
                  disabled={busy || idx === 0}
                  onClick={() => move(idx, -1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t.catMoveDown}
                  disabled={busy || idx === data.areas.length - 1}
                  onClick={() => move(idx, 1)}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t.edit}
                  disabled={busy}
                  onClick={() => startEdit(a)}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className={
                    confirmDel === a.id
                      ? "text-button danger"
                      : "icon-button"
                  }
                  aria-label={t.delete}
                  disabled={busy}
                  onClick={() => remove(a)}
                >
                  <Trash2 size={14} />
                  {confirmDel === a.id && t.confirmPurge}
                </button>
              </div>
            </div>
          ),
        )}
      </div>
      <form className="area-add-form" onSubmit={add}>
        <div
          className="swatch-row"
          role="radiogroup"
          aria-label={t.catNewColorPick}
        >
          {AREA_PALETTE.map((c) => (
            <button
              key={c.id}
              type="button"
              className={"swatch" + (newColor === c.hex ? " on" : "")}
              style={{ background: c.hex }}
              title={c[lang]}
              aria-label={c[lang]}
              aria-checked={newColor === c.hex}
              role="radio"
              onClick={() => setNewColor(c.hex)}
            />
          ))}
        </div>
        <div className="settings-row">
          <input
            value={newName}
            maxLength={40}
            placeholder={t.catNewPlaceholder}
            aria-label={t.catNewPlaceholder}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button
            type="submit"
            className="button small primary"
            disabled={busy || !newName.trim()}
          >
            <Plus size={14} /> {t.add}
          </button>
        </div>
      </form>
    </section>
  );
}

export function SettingsPage() {
  const { info, t } = useApp();
  return (
    <>
      <PageHead title={t.settings} />
      <Language />
      <Notifications />
      <GoogleCalendar />
      <Categories />
      <section className="panel settings">
        <h2>
          <Database size={17} /> {t.storageTitle}
        </h2>
        <p>{t.storageDesc}</p>
        <code>{info.dbPath}</code>
        <a className="button" href="/api/backup">
          <Download size={15} />
          {t.backupBtn}
        </a>
      </section>
    </>
  );
}
