import type { Agent, Approval, OfficeEvent } from "./officeState";

export const TOKEN_KEY = "vo.token";

export function logout(): void {
  localStorage.removeItem(TOKEN_KEY);
}

async function request(url: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<Response> {
  const r = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY)}` } });
  if (r.status === 401) {
    logout();
    window.dispatchEvent(new Event("vo:logout"));
  }
  return r;
}

export async function login(email: string, password: string): Promise<void> {
  const r = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (r.status === 401) throw new Error("Sai email hoặc mật khẩu");
  if (!r.ok) throw new Error(`Đăng nhập thất bại (${r.status})`);
  localStorage.setItem(TOKEN_KEY, (await r.json()).token);
}

export async function getJSON<T>(url: string): Promise<T> {
  const r = await request(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

export const getAgents = () => getJSON<Agent[]>("/api/agents");

export async function sendTask(agentId: string, text: string): Promise<void> {
  const r = await request(`/api/agents/${agentId}/tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!r.ok) throw new Error(`Gửi việc thất bại (${r.status})`);
}

export const getPendingApprovals = () => getJSON<Approval[]>("/api/approvals?status=pending");

export async function decideApproval(id: string, decision: "approve" | "reject", reason?: string): Promise<void> {
  const r = await request(`/api/approvals/${id}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision, reason }),
  });
  if (r.status === 409) throw new Error("Yêu cầu này đã được xử lý");
  if (!r.ok) throw new Error(`Gửi quyết định thất bại (${r.status})`);
}

export type Connection = { id: string; kind: string; name: string; meta: { login?: string }; toolCount: number; createdAt: string };

export const getConnections = () => getJSON<Connection[]>("/api/connections");

export async function createConnection(c: { name: string; token: string }): Promise<Connection> {
  const r = await request("/api/connections", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "github", ...c }),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.error ?? `Thêm kết nối thất bại (${r.status})`);
  return body;
}

export const eventsUrl = (loc: { protocol: string; host: string }, token: string) =>
  `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/ws?token=${encodeURIComponent(token)}`;

export function connectEvents(token: string, onEvent: (e: OfficeEvent) => void, onOpen: (open: boolean) => void): () => void {
  let ws: WebSocket, timer: ReturnType<typeof setTimeout>, closed = false;
  const retry = () => { if (!closed) timer = setTimeout(open, 2000); };
  const open = () => {
    ws = new WebSocket(eventsUrl(location, token));
    ws.onopen = () => onOpen(true);
    ws.onmessage = (m) => onEvent(JSON.parse(m.data));
    ws.onclose = () => {
      onOpen(false);
      if (!closed) request("/api/me").then((r) => r.status !== 401 && retry(), retry);
    };
  };
  open();
  return () => {
    closed = true;
    clearTimeout(timer);
    ws.close();
  };
}
