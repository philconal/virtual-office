import type { OfficeEvent } from "./officeState";
import { timelineText } from "./timeline";

const hhmm = (ts: string) => new Date(ts).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });

export function Timeline({ feed, names, onSelect }: {
  feed: OfficeEvent[]; names: Record<string, string>; onSelect: (agentId: string) => void;
}) {
  return (
    <div className="hud timeline" role="log" aria-label="Dòng thời gian">
      {feed.length === 0 && <div className="muted">Chưa có hoạt động nào.</div>}
      {feed.map((e) => (
        <button key={e.eventId} disabled={!e.agentId || !names[e.agentId]} onClick={() => e.agentId && onSelect(e.agentId)}>
          <span className="muted">{hhmm(e.ts)}</span>
          <span>{timelineText(e, e.agentId ? names[e.agentId] ?? e.agentId : "")}</span>
        </button>
      ))}
    </div>
  );
}
