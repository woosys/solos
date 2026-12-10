import { useState } from "react";
import { Check, Loader2, Plus, Trash2, X } from "lucide-react";
import { ModalFrame } from "./components";
import { useApp } from "./context";
import { dateKey, kindsFor } from "./lib";
import type { Draft, Item, Kind, Project } from "./types";

const toLocal = (s?: string | null) => {
  if (!s) return "";
  const d = new Date(s);
  return (
    dateKey(d) +
    "T" +
    String(d.getHours()).padStart(2, "0") +
    ":" +
    String(d.getMinutes()).padStart(2, "0")
  );
};
const iso = (local: string) => (local ? new Date(local).toISOString() : null);

export function ItemEditor({
  item,
  draft = {},
  close,
}: {
  item?: Item;
  draft?: Draft;
  close: () => void;
}) {
  const { data, lang, t, areaName, mutate } = useApp();
  const init = { ...draft, ...item };
  const [kind, setKind] = useState<Kind>(init.kind || "task"),
    [title, setTitle] = useState(init.title || ""),
    [description, setDescription] = useState(init.description || ""),
    [area, setArea] = useState(init.area_id || ""),
    [project, setProject] = useState(init.project_id || ""),
    [status, setStatus] = useState(init.status || "todo"),
    [priority, setPriority] = useState(init.priority || "normal"),
    [due, setDue] = useState(init.due_date || ""),
    [allDay, setAllDay] = useState(!!init.start_date || !init.start_at),
    [startDate, setStartDate] = useState(init.start_date || ""),
    [endDate, setEndDate] = useState(init.end_date || ""),
    [startAt, setStartAt] = useState(toLocal(init.start_at)),
    [endAt, setEndAt] = useState(toLocal(init.end_at)),
    [nextCheck, setNextCheck] = useState(init.next_check || ""),
    [links, setLinks] = useState<string[]>(init.links || []),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState(""),
    [confirmDelete, setConfirmDelete] = useState(false);
  const projects = data.projects.filter(
    (p) =>
      p.id === project ||
      (p.status !== "done" && (!area || p.area_id === area)),
  );
  const timed = kind === "event" && !allDay;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await mutate(
        item ? "/tasks/" + item.id : "/tasks",
        item ? "PATCH" : "POST",
        {
          title,
          description,
          kind,
          area_id: area || null,
          project_id: project || null,
          status,
          priority,
          due_date: kind === "task" ? due || null : null,
          start_at: timed ? iso(startAt) : null,
          end_at: timed ? iso(endAt) : null,
          start_date: kind === "event" && allDay ? startDate || null : null,
          end_date:
            kind === "event" && allDay && endDate && endDate !== startDate
              ? endDate
              : null,
          next_check: kind === "watch" ? nextCheck || null : null,
          links: links.map((l) => l.trim()).filter(Boolean),
          _updated_at: item?.updated_at,
        },
      );
      close();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <ModalFrame title={item ? t.editItem : t.newItem} close={close}>
      <form onSubmit={submit} className="editor">
        <div className="segmented" role="radiogroup" aria-label={t.kindLabel}>
          {kindsFor(lang).map((k) => (
            <button
              type="button"
              key={k.id}
              role="radio"
              aria-checked={kind === k.id}
              className={kind === k.id ? "on" : ""}
              onClick={() => {
                setKind(k.id);
                if (k.id !== "task" && status === "doing") setStatus("todo");
              }}
            >
              {k.name}
            </button>
          ))}
        </div>
        <input
          className="title-input"
          autoFocus={!item}
          required
          maxLength={300}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t.titlePlaceholder}
          aria-label={t.titleLabel}
        />
        <div className="area-picker" role="radiogroup" aria-label={t.categories}>
          {data.areas.map((a) => (
            <button
              type="button"
              key={a.id}
              role="radio"
              aria-checked={area === a.id}
              className={area === a.id ? "on" : ""}
              style={{ "--c": a.color } as React.CSSProperties}
              onClick={() => {
                setArea(area === a.id ? "" : a.id);
                if (
                  project &&
                  data.projects.find((p) => p.id === project)?.area_id !== a.id
                )
                  setProject("");
              }}
            >
              <i />
              {areaName(a)}
            </button>
          ))}
        </div>
        {kind === "task" && (
          <div className="form-row">
            <label>
              {t.dueDate}
              <input
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
            <label>
              {t.priority}
              <select
                value={priority}
                onChange={(e) =>
                  setPriority(e.target.value as Item["priority"])
                }
              >
                <option value="high">{t.prioHigh}</option>
                <option value="normal">{t.prioNormal}</option>
                <option value="low">{t.prioLow}</option>
              </select>
            </label>
          </div>
        )}
        {kind === "event" && (
          <>
            <label className="toggle">
              <input
                type="checkbox"
                checked={allDay}
                onChange={(e) => setAllDay(e.target.checked)}
              />
              {t.allDay}
            </label>
            {allDay ? (
              <div className="form-row">
                <label>
                  {t.start}
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      if (endDate && endDate < e.target.value) setEndDate("");
                    }}
                  />
                </label>
                <label>
                  {t.endOptional}
                  <input
                    type="date"
                    min={startDate}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </label>
              </div>
            ) : (
              <div className="form-row">
                <label>
                  {t.start}
                  <input
                    type="datetime-local"
                    required
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                  />
                </label>
                <label>
                  {t.endOptional}
                  <input
                    type="datetime-local"
                    min={startAt}
                    value={endAt}
                    onChange={(e) => setEndAt(e.target.value)}
                  />
                </label>
              </div>
            )}
          </>
        )}
        {kind === "watch" && (
          <label>
            {t.nextCheckDate}
            <input
              type="date"
              value={nextCheck}
              onChange={(e) => setNextCheck(e.target.value)}
            />
          </label>
        )}
        {kind !== "event" && (
          <label>
            {t.status}
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as Item["status"])}
            >
              <option value="todo">
                {kind === "watch" ? t.statusWatching : t.statusTodo}
              </option>
              {kind === "task" && <option value="doing">{t.statusDoing}</option>}
              <option value="done">
                {kind === "watch" ? t.statusEnded : t.statusDone}
              </option>
            </select>
          </label>
        )}
        {projects.length > 0 && (
          <label>
            {t.project}
            <select
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">{t.none}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t.memo}
          <textarea
            rows={3}
            maxLength={12000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="links-edit">
          <span>{t.linksLabel}</span>
          {links.map((l, i) => (
            <div key={i} className="link-input">
              <input
                value={l}
                maxLength={2000}
                placeholder={t.linkPlaceholder}
                onChange={(e) =>
                  setLinks(links.map((x, j) => (j === i ? e.target.value : x)))
                }
              />
              <button
                type="button"
                className="icon-button"
                aria-label={t.removeLink}
                onClick={() => setLinks(links.filter((_, j) => j !== i))}
              >
                <X size={15} />
              </button>
            </div>
          ))}
          {links.length < 20 && (
            <button
              type="button"
              className="text-button"
              onClick={() => setLinks([...links, ""])}
            >
              <Plus size={14} /> {t.addLink}
            </button>
          )}
        </div>
        {err && (
          <div role="alert" className="form-error">
            {err}
          </div>
        )}
        <div className="modal-footer">
          {item && (
            <button
              type="button"
              className="text-button danger"
              disabled={busy}
              onClick={async () => {
                if (!confirmDelete) return setConfirmDelete(true);
                setBusy(true);
                try {
                  await mutate(
                    "/tasks/" + item.id,
                    "DELETE",
                    undefined,
                    t.movedToTrash,
                  );
                  close();
                } catch (e) {
                  setErr((e as Error).message);
                  setBusy(false);
                }
              }}
            >
              <Trash2 size={14} />
              {confirmDelete ? t.confirmDelete : t.delete}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>
            {t.cancel}
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? (
              <Loader2 size={15} className="spin" />
            ) : (
              <Check size={15} />
            )}
            {t.save}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

export function ProjectEditor({
  project,
  area: initialArea,
  close,
}: {
  project?: Project;
  area?: string | null;
  close: () => void;
}) {
  const { data, t, areaName, mutate } = useApp();
  const [name, setName] = useState(project?.name || ""),
    [description, setDescription] = useState(project?.description || ""),
    [area, setArea] = useState(project?.area_id || initialArea || ""),
    [status, setStatus] = useState(project?.status || "active"),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState("");
  return (
    <ModalFrame title={project ? t.editProject : t.newProject} close={close}>
      <form
        className="editor"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await mutate(
              project ? "/projects/" + project.id : "/projects",
              project ? "PATCH" : "POST",
              {
                name,
                description,
                area_id: area || null,
                status,
              },
            );
            close();
          } catch (e) {
            setErr((e as Error).message);
            setBusy(false);
          }
        }}
      >
        <input
          className="title-input"
          autoFocus
          required
          maxLength={160}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t.projectNamePlaceholder}
          aria-label={t.projectNamePlaceholder}
        />
        <label>
          {t.categories}
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">{t.uncategorized}</option>
            {data.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {areaName(a)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.status}
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as Project["status"])}
          >
            <option value="active">{t.projActive}</option>
            <option value="paused">{t.projPaused}</option>
            <option value="done">{t.projDone}</option>
          </select>
        </label>
        <label>
          {t.description}
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {err && (
          <div role="alert" className="form-error">
            {err}
          </div>
        )}
        <div className="modal-footer">
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>
            {t.cancel}
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            <Check size={15} />
            {t.save}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}
