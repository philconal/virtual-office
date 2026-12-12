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

export type ApprovalMode = "auto" | "ask";
export type ToolConfig = { name: string; approval: ApprovalMode; connection?: string | null };
export type AgentInput = {
  name: string; role: string; avatar: "human" | "robot"; avatarColor: string; systemPrompt: string; model: string;
  temperature: number; deskSeat: string | null; maxSteps: number; tools: ToolConfig[];
};
export type AgentDetail = AgentInput & { id: string; version: number };
export type CatalogTool = { name: string; description: string; readOnly: boolean; requires?: string | null };
export type Catalog = { builtin: CatalogTool[]; connections: { id: string; name: string; kind: string; tools: CatalogTool[] }[] };

export const GONE = "Agent không còn tồn tại";

async function agentCall<T>(url: string, init: RequestInit & { headers?: Record<string, string> }, failed: string): Promise<T> {
  const r = await request(url, init);
  const body = r.status === 204 ? null : await r.json().catch(() => null);
  if (r.status === 404) throw new Error(GONE);
  if (!r.ok) throw new Error(body?.error ?? `${failed} (${r.status})`);
  return body;
}

const json = (method: string, input: AgentInput, headers: Record<string, string> = {}) =>
  ({ method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(input) });

export const getAgent = (slug: string) => agentCall<AgentDetail>(`/api/agents/${slug}`, {}, "Tải agent thất bại");
export const createAgent = (input: AgentInput) => agentCall<AgentDetail>("/api/agents", json("POST", input), "Tạo agent thất bại");
export const updateAgent = (slug: string, version: number, input: AgentInput) =>
  agentCall<AgentDetail>(`/api/agents/${slug}`, json("PUT", input, { "If-Match": String(version) }), "Lưu agent thất bại");
export const archiveAgent = (slug: string) => agentCall<null>(`/api/agents/${slug}`, { method: "DELETE" }, "Xoá agent thất bại");
export const getTools = () => getJSON<Catalog>("/api/tools");
export const getModels = () => getJSON<string[]>("/api/models");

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

export type TaskView = {
  id: string; agentId: string; input: string; status: string; result: string | null; error: string | null;
  createdAt: string; finishedAt: string | null;
};
export const TASK_PAGE = 20;

export const getTasks = (agent: string, older?: TaskView) =>
  getJSON<TaskView[]>(`/api/tasks?agent=${encodeURIComponent(agent)}&limit=${TASK_PAGE}` +
    (older ? `&before=${encodeURIComponent(older.createdAt)}&beforeId=${older.id}` : ""));

export const EVENT_PAGE = 500;

export const getTaskEvents = (id: string, after = 0) =>
  getJSON<OfficeEvent[]>(`/api/tasks/${id}/events?after=${after}&limit=${EVENT_PAGE}`);

export async function cancelTask(id: string): Promise<"cancelled" | "cancelling"> {
  const r = await request(`/api/tasks/${id}/cancel`, { method: "POST" });
  if (r.status === 409) throw new Error("Task đã kết thúc");
  if (r.status === 404) throw new Error("Task không còn tồn tại");
  if (!r.ok) throw new Error(`Huỷ task thất bại (${r.status})`);
  return (await r.json()).status;
}

export const getEvents = (limit: number) => getJSON<OfficeEvent[]>(`/api/events?limit=${limit}`);
