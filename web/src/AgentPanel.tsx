import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cancelTask, decideApproval, EVENT_PAGE, getTaskEvents, getTasks, sendTask, TASK_PAGE, type TaskView } from "./api";
import { ACTIVE, chatFromTasks, durationLabel, eventsAfter, logFromEvents, withFirstPage } from "./history";
import type { AgentView, LogEntry, OfficeEvent } from "./officeState";

type Tab = "work" | "chat" | "history";
const TABS: [Tab, string][] = [["work", "Công việc"], ["chat", "Chat"], ["history", "Lịch sử"]];
const STATUS_TEXT: Record<string, string> = {
  queued: "đang chờ", running: "đang chạy", waiting_approval: "chờ duyệt", completed: "xong", failed: "lỗi", cancelled: "đã huỷ",
};

function LogLines({ lines }: { lines: LogEntry[] }) {
  return <>{lines.map((l) => <div key={l.id} className={`entry ${l.kind}`}>{l.kind === "tool" ? `🔧 ${l.text}` : l.text}</div>)}</>;
}

function TaskLog({ taskId, live, busy, empty, online }: { taskId: string | null; live: LogEntry[]; busy: boolean; empty: string; online: boolean }) {
  const [loaded, setLoaded] = useState<{ taskId: string; events: OfficeEvent[] } | null>(null);
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const last = useRef<{ taskId: string; after: number } | null>(null);
  useEffect(() => {
    setError("");
    if (!taskId || !online) return;
    let stale = false;
    const after = last.current?.taskId === taskId ? last.current.after : 0;
    eventsAfter((a) => getTaskEvents(taskId, a), EVENT_PAGE, after).then(
      (events) => {
        if (stale) return;
        last.current = { taskId, after: Number(events.at(-1)?.eventId ?? after) };
        setLoaded((prev) => ({ taskId, events: [...(prev?.taskId === taskId ? prev.events : []), ...events] }));
      },
      (e) => { if (!stale) setError((e as Error).message); },
    );
    return () => { stale = true; };
  }, [taskId, online]);
  const lines = useMemo(() => {
    const stored = loaded?.taskId === taskId ? logFromEvents(loaded.events) : [];
    const seen = new Set(stored.map((l) => l.id));
    return [...stored, ...live.filter((l) => l.taskId === taskId && !seen.has(l.id))].slice(-200);
  }, [loaded, live, taskId]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [lines.length]);

  return (
    <div className="log">
      {error && <div className="error">{error}</div>}
      {lines.length === 0 && !error && <div className="muted">{empty}</div>}
      <LogLines lines={lines} />
      {busy && <div className="muted">⏳ đang làm việc…</div>}
      <div ref={end} />
    </div>
  );
}

export function AgentPanel({ agent, online, onClose, onRefresh, onEdit }: {
  agent: AgentView; online: boolean; onClose: () => void; onRefresh: () => void; onEdit?: () => void;
}) {
  const [tab, setTab] = useState<Tab>("work");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [reason, setReason] = useState("");
  const [deciding, setDeciding] = useState(false);
  const [tasks, setTasks] = useState<TaskView[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [paging, setPaging] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string[]>([]);
  const [opened, setOpened] = useState<string | null>(null);
  const first = useRef(true);

  const load = useCallback(async (older?: TaskView) => {
    try {
      const page = await getTasks(agent.id, older);
      setTasks((prev) => (older ? [...prev, ...page] : withFirstPage(page, prev)));
      if (older || first.current) setHasMore(page.length === TASK_PAGE);
      first.current = false;
    } catch (e) {
      setError((e as Error).message);
    }
  }, [agent.id]);
  useEffect(() => { load(); }, [load, agent.status]);
  const more = async () => {
    setPaging(true);
    await load(tasks[tasks.length - 1]);
    setPaging(false);
  };

  const submit = async () => {
    if (!text.trim()) return;
    setSending(true);
    setError("");
    try {
      await sendTask(agent.id, text.trim());
      setText("");
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const cancel = async (id: string) => {
    if (cancelling.includes(id)) return;
    setConfirming(null);
    setError("");
    setCancelling((c) => [...c, id]);
    try {
      if (await cancelTask(id) === "cancelled") setCancelling((c) => c.filter((x) => x !== id));
    } catch (e) {
      setError((e as Error).message);
      setCancelling((c) => c.filter((x) => x !== id));
    }
    load();
  };
  const approval = agent.pendingApproval;
  useEffect(() => { setReason(""); }, [approval?.approvalId]);
  const decide = async (decision: "approve" | "reject") => {
    if (!approval) return;
    setDeciding(true);
    setError("");
    try {
      await decideApproval(approval.approvalId, decision, decision === "reject" && reason.trim() ? reason.trim() : undefined);
      setReason("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDeciding(false);
      onRefresh();
    }
  };
  const busy = agent.status !== "idle";
  const active = tasks.filter((t) => ACTIVE.includes(t.status));
  const chat = useMemo(() => chatFromTasks(tasks), [tasks]);
  const loadMore = hasMore && (
    <button className="edit" disabled={paging} onClick={more}>{paging ? "Đang tải…" : "Tải thêm"}</button>
  );

  return (
    <div className="hud panel">
      <div className="panel-head">
        <div>
          <div className="title">{agent.avatar === "robot" ? "🤖" : "🧑‍💻"} {agent.name}</div>
          <div className="muted">{agent.role}</div>
        </div>
        <div className="panel-actions">
          {onEdit && <button className="edit" onClick={onEdit} aria-label={`Sửa ${agent.name}`}>Sửa</button>}
          <button className="close" onClick={onClose} aria-label="Đóng">×</button>
        </div>
      </div>
      <div className="tabs">
        {TABS.map(([id, label]) => (
          <button key={id} aria-pressed={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {error && <div className="error">{error}</div>}
      {tab === "work" && (
        <>
          <TaskLog online={online} taskId={active[0]?.id ?? tasks[0]?.id ?? null} live={agent.log} busy={busy && agent.status !== "waiting"}
            empty="Chưa có việc nào. Giao việc ở ô bên dưới." />
          {agent.status === "waiting" && <div className="muted">⏸ đang chờ duyệt…</div>}
          {approval && (
            <div className="approval">
              <div>Cần duyệt: <code>{approval.tool}</code></div>
              <details>
                <summary className="muted">Tham số</summary>
                <pre>{approval.argsPreview}</pre>
              </details>
              <input placeholder="Lý do từ chối (không bắt buộc)" aria-label="Lý do từ chối" value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="approval-actions">
                <button className="send" disabled={deciding} onClick={() => decide("approve")}>Phê duyệt</button>
                <button className="send reject" disabled={deciding} onClick={() => decide("reject")}>Từ chối</button>
              </div>
            </div>
          )}
          {active.map((t) => (
            <div key={t.id} className="active-task">
              <span className="what">{t.input}</span>
              {confirming === t.id ? (
                <span role="group" aria-label="Xác nhận huỷ">
                  <button className="send reject" onClick={() => cancel(t.id)}>Xác nhận huỷ</button>
                  <button className="send" onClick={() => setConfirming(null)}>Không</button>
                </span>
              ) : (
                <button className="send reject" disabled={cancelling.includes(t.id)} aria-label={`Huỷ việc: ${t.input}`}
                  onClick={() => setConfirming(t.id)}>
                  {cancelling.includes(t.id) ? "Đang huỷ…" : "Huỷ"}
                </button>
              )}
            </div>
          ))}
          <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={`Giao việc cho ${agent.name}…`}
            aria-label={`Giao việc cho ${agent.name}`}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(); }} rows={3} />
          <button className="send" disabled={sending || busy || !text.trim()} onClick={submit}>
            {busy ? "Đang bận" : "Giao việc (⌘↵)"}
          </button>
        </>
      )}
      {tab === "chat" && (
        <div className="log">
          {chat.length === 0 && <div className="muted">Chưa có hội thoại nào.</div>}
          {loadMore}
          {chat.map((c, i) => <div key={i} className={`entry ${c.role}`}>{c.text}</div>)}
        </div>
      )}
      {tab === "history" && (
        <div className="log">
          {tasks.length === 0 && <div className="muted">Chưa có task nào.</div>}
          {tasks.map((t) => (
            <div key={t.id} className="history-item">
              <button aria-expanded={t.id === opened} onClick={() => setOpened(t.id === opened ? null : t.id)}>
                <span className="what">{t.input}</span>
                <span className="muted">{STATUS_TEXT[t.status] ?? t.status}</span>
                <span className="muted">{durationLabel(t)}</span>
              </button>
              {t.id === opened && <TaskLog online={online} taskId={t.id} live={agent.log} busy={false} empty="Không có log." />}
            </div>
          ))}
          {loadMore}
        </div>
      )}
    </div>
  );
}
