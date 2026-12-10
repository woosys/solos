import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  CalendarDays,
  Check,
  Eye,
  Flag,
  Link2,
  Plus,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import { useApp } from "./context";
import { when } from "./lib";
import type { Item, Kind } from "./types";

export function ModalFrame({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const { t } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement;
    const handle = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const els = ref.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]),input,select,textarea,a[href],[tabindex="0"]',
        );
        if (!els?.length) return;
        const first = els[0],
          last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handle);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handle);
      document.body.style.overflow = overflow;
      prev?.focus();
    };
  }, []);
  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-button" aria-label={t.close} onClick={close}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function Empty({
  icon: Icon = Sparkles,
  title,
  children,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <Icon size={24} strokeWidth={1.5} />
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function Section({
  title,
  icon,
  count,
  tone,
  action,
  children,
}: {
  title: string;
  icon?: string;
  count?: number;
  tone?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={"section " + (tone || "")}>
      <header>
        <h2>
          {icon && <span className="section-icon">{icon}</span>}
          {title}
        </h2>
        {count != null && <span className="count">{count}</span>}
        {action}
      </header>
      <div className="rows">{children}</div>
    </section>
  );
}

export function AreaTag({ id }: { id: string | null }) {
  const { area, areaName } = useApp();
  const a = area(id);
  return (
    <span className="area-tag">
      <i style={{ background: a?.color || "var(--none)" }} />
      {areaName(a)}
    </span>
  );
}

export function ItemRow({
  item: t,
  showArea = true,
  extra,
}: {
  item: Item;
  showArea?: boolean;
  extra?: ReactNode;
}) {
  const { today, lang, t: ui, project, open, mutate, color: colorOf } = useApp();
  const w = when(t, today, lang),
    p = project(t.project_id),
    color = colorOf(t);
  const checkable = t.kind === "task" || t.kind === "someday";
  return (
    <div className={"item-row" + (t.status === "done" ? " done" : "")}>
      {checkable ? (
        <button
          className="check"
          style={{ borderColor: color }}
          aria-label={t.status === "done" ? ui.markUndone : ui.markDone}
          onClick={() =>
            mutate(
              "/tasks/" + t.id,
              "PATCH",
              {
                status: t.status === "done" ? "todo" : "done",
                _updated_at: t.updated_at,
              },
              t.status === "done" ? ui.reopened : ui.completed,
            ).catch(() => {})
          }
        >
          {t.status === "done" && <Check size={12} strokeWidth={3} />}
        </button>
      ) : (
        <span className="kind-icon" style={{ color }}>
          {t.kind === "event" ? <CalendarDays size={16} /> : <Eye size={16} />}
        </span>
      )}
      <button
        className="item-main"
        onClick={() => open({ type: "item", item: t })}
      >
        <span className="item-title">
          {t.priority === "high" && t.status !== "done" && (
            <Flag size={13} className="flag" />
          )}
          {t.title}
        </span>
        {(showArea || p || t.links.length > 0 || t.status === "doing") && (
          <span className="item-meta">
            {showArea && <AreaTag id={t.area_id} />}
            {p && <span>{p.name}</span>}
            {t.status === "doing" && <span className="doing">{ui.inProgress}</span>}
            {t.links.length > 0 && (
              <span>
                <Link2 size={11} />
                {t.links.length}
              </span>
            )}
          </span>
        )}
      </button>
      {w && <span className={"when " + (w.tone || "")}>{w.text}</span>}
      {extra}
    </div>
  );
}

export function QuickAdd({
  area,
  kind = "task",
  placeholder,
}: {
  area?: string | null;
  kind?: Kind;
  placeholder?: string;
}) {
  const { mutate, t } = useApp();
  const [value, setValue] = useState("");
  const ph = placeholder ?? t.quickAddTask;
  return (
    <form
      className="quick-add"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!value.trim()) return;
        try {
          await mutate(
            "/tasks",
            "POST",
            { title: value.trim(), area_id: area || null, kind },
            t.added,
          );
          setValue("");
        } catch {}
      }}
    >
      <Plus size={16} />
      <input
        value={value}
        maxLength={300}
        onChange={(e) => setValue(e.target.value)}
        placeholder={ph}
        aria-label={ph}
      />
    </form>
  );
}

export function PageHead({
  title,
  sub,
  color,
  children,
}: {
  title: string;
  sub?: ReactNode;
  color?: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <h1>
          {color && <i className="title-dot" style={{ background: color }} />}
          {title}
        </h1>
        {sub && <p>{sub}</p>}
      </div>
      {children}
    </div>
  );
}
