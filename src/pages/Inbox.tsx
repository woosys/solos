import { Fragment, useEffect, useRef, useState } from "react";
import { Download, FileText, Inbox, Paperclip, Trash2 } from "lucide-react";
import { Empty, PageHead } from "../components";
import { useApp } from "../context";
import { api, dateKey, hm, md } from "../lib";
import type { Message } from "../types";

const size = (n: number) =>
  n < 1024
    ? `${n}B`
    : n < 1048576
      ? `${Math.round(n / 1024)}KB`
      : `${(n / 1048576).toFixed(1)}MB`;
const isImage = (name: string) => /\.(png|jpe?g|gif|webp|heic)$/i.test(name);
const fileUrl = (id: string) => "/api/files/" + id;

// 본문의 주소는 눌러서 열 수 있게 한다.
function Linked({ text }: { text: string }) {
  return (
    <p>
      {text.split(/(https?:\/\/[^\s<>"]+)/g).map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer">
            {part}
          </a>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </p>
  );
}

export function InboxPage({ id }: { id?: string }) {
  const { data, today, reload, mutate } = useApp();
  const [list, setList] = useState<Message[] | null>(null),
    [open, setOpen] = useState<string | null>(id || null),
    [error, setError] = useState("");
  const scrolled = useRef(false);
  // 앱으로 돌아오면 App이 다시 읽으니(data가 바뀜) 같이 다시 읽는다.
  useEffect(() => {
    api("/messages").then(setList, (e) => setError(e.message));
  }, [data]);
  useEffect(() => {
    if (id) setOpen(id);
    scrolled.current = false;
  }, [id]);
  // 열면 읽음으로 바꾼다. 알림으로 들어왔으면 그 메시지로 한 번 스크롤한다.
  useEffect(() => {
    const m = list?.find((m) => m.id === open);
    if (!m) return;
    if (!m.read_at)
      api(`/messages/${m.id}`, "PATCH", { read: true }).then(reload, () => {});
    if (id === m.id && !scrolled.current) {
      scrolled.current = true;
      document.getElementById("msg-" + m.id)?.scrollIntoView();
    }
  }, [open, list]);
  const when = (iso: string) => {
    const k = dateKey(new Date(iso));
    return (k === today ? "" : md(k) + " ") + hm(iso);
  };
  const remove = async (m: Message) => {
    if (!confirm(`"${m.title}"을 지울까요? 파일도 같이 지워져요.`)) return;
    await mutate(`/messages/${m.id}`, "DELETE", undefined, "지웠어요.");
  };
  return (
    <>
      <PageHead
        title="받은함"
        sub="에이전트가 보낸 메시지와 파일. solos send로 들어와요."
      />
      {error && <div className="error-banner">{error}</div>}
      {list && !list.length && (
        <Empty icon={Inbox} title="받은 메시지가 없어요" />
      )}
      {!!list?.length && (
        <div className="panel inbox">
          {list.map((m) => {
            const on = open === m.id;
            return (
              <article
                key={m.id}
                id={"msg-" + m.id}
                className={"msg" + (m.read_at ? "" : " unread")}
              >
                <button
                  className="msg-head"
                  aria-expanded={on}
                  onClick={() => setOpen(on ? null : m.id)}
                >
                  <i className="msg-dot" />
                  <strong>{m.title}</strong>
                  {m.files.length > 0 && (
                    <span className="msg-clip">
                      <Paperclip size={13} />
                      {m.files.length}
                    </span>
                  )}
                  <time>{when(m.created_at)}</time>
                </button>
                {on && (
                  <div className="msg-body">
                    {m.body && <Linked text={m.body} />}
                    {m.files
                      .filter((f) => isImage(f.name))
                      .map((f) => (
                        <a
                          key={f.id}
                          href={fileUrl(f.id)}
                          target="_blank"
                          rel="noopener"
                        >
                          <img
                            src={fileUrl(f.id)}
                            alt={f.name}
                            loading="lazy"
                          />
                        </a>
                      ))}
                    {m.files.length > 0 && (
                      <ul className="msg-files">
                        {m.files.map((f) => (
                          <li key={f.id}>
                            <a
                              href={fileUrl(f.id)}
                              target="_blank"
                              rel="noopener"
                            >
                              <FileText size={15} />
                              <span>{f.name}</span>
                              <small>{size(f.size)}</small>
                            </a>
                            <a
                              className="icon-button"
                              href={fileUrl(f.id) + "?download=1"}
                              aria-label={f.name + " 내려받기"}
                            >
                              <Download size={15} />
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="msg-actions">
                      <button
                        className="text-button danger"
                        onClick={() => remove(m)}
                      >
                        <Trash2 size={14} />
                        지우기
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
