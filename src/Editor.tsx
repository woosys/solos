import { useState } from "react";
import { Check, Loader2, Plus, Trash2, X } from "lucide-react";
import { ModalFrame } from "./components";
import { useApp } from "./context";
import { dateKey, KINDS } from "./lib";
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
  const { data, mutate } = useApp();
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
    <ModalFrame title={item ? "항목 편집" : "새 항목"} close={close}>
      <form onSubmit={submit} className="editor">
        <div className="segmented" role="radiogroup" aria-label="종류">
          {KINDS.map((k) => (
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
          placeholder="무엇을?"
          aria-label="제목"
        />
        <div className="area-picker" role="radiogroup" aria-label="카테고리">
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
              {a.name}
            </button>
          ))}
        </div>
        {kind === "task" && (
          <div className="form-row">
            <label>
              마감일
              <input
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
            <label>
              우선순위
              <select
                value={priority}
                onChange={(e) =>
                  setPriority(e.target.value as Item["priority"])
                }
              >
                <option value="high">높음</option>
                <option value="normal">보통</option>
                <option value="low">낮음</option>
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
              종일
            </label>
            {allDay ? (
              <div className="form-row">
                <label>
                  시작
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
                  끝 (선택)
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
                  시작
                  <input
                    type="datetime-local"
                    required
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                  />
                </label>
                <label>
                  끝 (선택)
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
            다음에 확인할 날
            <input
              type="date"
              value={nextCheck}
              onChange={(e) => setNextCheck(e.target.value)}
            />
          </label>
        )}
        {kind !== "event" && (
          <label>
            상태
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as Item["status"])}
            >
              <option value="todo">
                {kind === "watch" ? "지켜보는 중" : "할 일"}
              </option>
              {kind === "task" && <option value="doing">진행 중</option>}
              <option value="done">{kind === "watch" ? "끝남" : "완료"}</option>
            </select>
          </label>
        )}
        {projects.length > 0 && (
          <label>
            프로젝트
            <select
              value={project}
              onChange={(e) => setProject(e.target.value)}
            >
              <option value="">없음</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          메모
          <textarea
            rows={3}
            maxLength={12000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <div className="links-edit">
          <span>링크 · 파일 경로</span>
          {links.map((l, i) => (
            <div key={i} className="link-input">
              <input
                value={l}
                maxLength={2000}
                placeholder="https://… 또는 ~/notes/…"
                onChange={(e) =>
                  setLinks(links.map((x, j) => (j === i ? e.target.value : x)))
                }
              />
              <button
                type="button"
                className="icon-button"
                aria-label="링크 지우기"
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
              <Plus size={14} /> 링크 추가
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
                    "휴지통으로 옮겼어요.",
                  );
                  close();
                } catch (e) {
                  setErr((e as Error).message);
                  setBusy(false);
                }
              }}
            >
              <Trash2 size={14} />
              {confirmDelete ? "정말 지우기" : "지우기"}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="button" onClick={close}>
            취소
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {busy ? (
              <Loader2 size={15} className="spin" />
            ) : (
              <Check size={15} />
            )}
            저장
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
  const { data, mutate } = useApp();
  const [name, setName] = useState(project?.name || ""),
    [description, setDescription] = useState(project?.description || ""),
    [area, setArea] = useState(project?.area_id || initialArea || ""),
    [status, setStatus] = useState(project?.status || "active"),
    [busy, setBusy] = useState(false),
    [err, setErr] = useState("");
  return (
    <ModalFrame title={project ? "프로젝트 편집" : "새 프로젝트"} close={close}>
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
          placeholder="프로젝트 이름"
          aria-label="프로젝트 이름"
        />
        <label>
          카테고리
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">분류 안 됨</option>
            {data.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          상태
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as Project["status"])}
          >
            <option value="active">진행 중</option>
            <option value="paused">잠시 멈춤</option>
            <option value="done">끝남</option>
          </select>
        </label>
        <label>
          설명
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
            취소
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            <Check size={15} />
            저장
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}
