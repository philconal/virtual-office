import type { OfficeEvent } from "./officeState";

const FEED_MAX = 50;
const clip = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").slice(0, 60);

export function timelineText(e: OfficeEvent, name: string): string | null {
  const p = e.payload;
  const line = (icon: string, detail: string) => `${icon} ${[name, detail].filter(Boolean).join(" · ")}`;
  switch (e.type) {
    case "TASK_STARTED": return line("▶", clip(p.input));
    case "AGENT_MESSAGE": return line("💬", clip(p.text));
    case "AGENT_TOOL_STARTED": return line("🔧", p.tool);
    case "TASK_COMPLETED": return line("✅", "hoàn thành");
    case "TASK_FAILED": return line("⚠️", "lỗi");
    case "TASK_CANCELLED": return line("⛔", "đã huỷ");
    case "APPROVAL_REQUESTED": return line("⏸", `chờ duyệt ${p.tool}`);
    case "APPROVAL_DECIDED": return String(p.decision).startsWith("approve") ? line("✔", "đã duyệt") : line("✖", "đã từ chối");
    case "AGENT_CREATED": return line("✨", "agent mới");
    default: return null;
  }
}

export const mergeFeed = (feed: OfficeEvent[], incoming: OfficeEvent[]): OfficeEvent[] => {
  const seen = new Set<string>();
  return [...incoming, ...feed]
    .filter((e) => timelineText(e, "") !== null && !seen.has(e.eventId) && seen.add(e.eventId))
    .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts) || b.eventId.localeCompare(a.eventId, undefined, { numeric: true }))
    .slice(0, FEED_MAX);
};
