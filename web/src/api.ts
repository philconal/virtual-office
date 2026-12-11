// Talks to agent-runtime through the Vite proxy: REST under /api, live events on /ws.
import type { Agent, OfficeEvent } from "./officeState";

export async function getJSON<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

export const getAgents = () => getJSON<Agent[]>("/api/agents");

export async function sendTask(agentId: string, text: string): Promise<void> {
  const r = await fetch(`/api/agents/${agentId}/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (r.status === 409) throw new Error("Agent đang bận, chờ xong việc hiện tại đã.");
  if (!r.ok) throw new Error(`Gửi việc thất bại (${r.status})`);
}

/** Keeps a WebSocket open (reconnecting every 2 s); each (re)connect starts with a SNAPSHOT event. */
export function connectEvents(onEvent: (e: OfficeEvent) => void, onOpen: (open: boolean) => void): () => void {
  let ws: WebSocket, timer: number, closed = false;
  const open = () => {
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    ws.onopen = () => onOpen(true);
    ws.onmessage = (m) => onEvent(JSON.parse(m.data));
    ws.onclose = () => {
      onOpen(false);
      if (!closed) timer = window.setTimeout(open, 2000);
    };
  };
  open();
  return () => {
    closed = true;
    clearTimeout(timer);
    ws.close();
  };
}
