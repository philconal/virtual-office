import type { Agent, Approval, OfficeEvent } from "./officeState";
import type { UsageReport } from "./usage";

export const TOKEN_KEY = "vo.token";
export const WORKSPACE_KEY = "vo.workspace";
export const FORBIDDEN = "Bạn không có quyền thực hiện thao tác này";

export class Forbidden extends Error {}

export function logout(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export function setWorkspace(id: string | null): void {
  if (id) localStorage.setItem(WORKSPACE_KEY, id);
  else localStorage.removeItem(WORKSPACE_KEY);
}

async function request(url: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<Response> {
  const workspace = localStorage.getItem(WORKSPACE_KEY);
  const r = await fetch(url, {
    ...init,
    headers: { ...init.headers, Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY)}`, ...(workspace && { "X-Workspace-Id": workspace }) },
  });
  if (r.status === 401) {
    logout();
    window.dispatchEvent(new Event("vo:logout"));
  }
  if (r.status === 403) throw new Forbidden((await r.json().catch(() => null))?.error ?? FORBIDDEN);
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

export async function createConnection(c: { name: string; token: string; kind?: "github" | "anthropic" }): Promise<Connection> {
  const r = await request("/api/connections", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "github", ...c }),
  });
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.error ?? `Thêm kết nối thất bại (${r.status})`);
  return body;
}

export const eventsUrl = (loc: { protocol: string; host: string }, token: string) => {
  const workspace = localStorage.getItem(WORKSPACE_KEY);
  return `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/ws?token=${encodeURIComponent(token)}` +
    (workspace ? `&workspace=${encodeURIComponent(workspace)}` : "");
};

export function connectEvents(token: string, onEvent: (e: OfficeEvent) => void, onOpen: (open: boolean) => void) {
  let ws: WebSocket, timer: ReturnType<typeof setTimeout>, closed = false;
  const retry = () => { if (!closed) timer = setTimeout(open, 2000); };
  const open = () => {
    ws = new WebSocket(eventsUrl(location, token));
    ws.onopen = () => onOpen(true);
    ws.onmessage = (m) => onEvent(JSON.parse(m.data));
    ws.onclose = () => {
      onOpen(false);
      if (!closed)
        request("/api/me").then(
          (r) => r.status !== 401 && retry(),
          (e) => (e instanceof Forbidden ? window.dispatchEvent(new Event("vo:membership")) : retry()),
        );
    };
  };
  open();
  const dispose = () => {
    closed = true;
    clearTimeout(timer);
    ws.close();
  };
  return Object.assign(dispose, { send: (m: object) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); } });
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

export type WorkspaceRole = "owner" | "member";
export type WorkspaceInfo = { id: string; name: string; role: WorkspaceRole };
export type Me = { email: string; displayName: string; workspace: WorkspaceInfo; workspaces: WorkspaceInfo[] };
export type Member = { userId: string; email: string; displayName: string; role: WorkspaceRole; joinedAt: string };
export type InvitePeek = { workspaceName: string; email: string; existingUser: boolean };

export const getMe = () => getJSON<Me>("/api/me");

async function call<T>(url: string, method: string, body: unknown, failed: string, map: Record<number, string> = {}): Promise<T> {
  const r = await request(url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new Error(map[r.status] ?? out?.error ?? `${failed} (${r.status})`);
  return out;
}

export const createWorkspace = (name: string) => call<WorkspaceInfo>("/api/workspaces", "POST", { name }, "Tạo workspace thất bại");
export const getMembers = () => getJSON<Member[]>("/api/members");
export const changeRole = (userId: string, role: WorkspaceRole) => call<null>(`/api/members/${userId}`, "PATCH", { role }, "Đổi quyền thất bại");
export const removeMember = (userId: string) => call<null>(`/api/members/${userId}`, "DELETE", undefined, "Xoá thành viên thất bại");
export const createInvite = (email: string, role: WorkspaceRole) =>
  call<{ inviteUrl: string }>("/api/members/invites", "POST", { email, role }, "Tạo lời mời thất bại", { 409: "Người này đã là thành viên" })
    .then((r) => location.origin + r.inviteUrl);

export const inviteToken = (hash: string) => /^#\/invite\/([^/?]+)/.exec(hash)?.[1] ?? null;

async function publicCall<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const out = await r.json().catch(() => null);
  if (r.status === 410) throw new Error("Lời mời đã hết hạn hoặc đã được dùng");
  if (r.status === 404) throw new Error("Lời mời không tồn tại");
  if (r.status === 401) throw new Error("Sai mật khẩu");
  if (!r.ok) throw new Error(out?.error ?? `Yêu cầu thất bại (${r.status})`);
  return out;
}

export const peekInvite = (token: string) => publicCall<InvitePeek>(`/api/invites/${encodeURIComponent(token)}`);

export async function acceptInvite(token: string, peek: InvitePeek, input: { displayName: string; password: string }): Promise<void> {
  const body = peek.existingUser ? { password: input.password } : input;
  const { token: jwt, workspaceId } = await publicCall<{ token: string; workspaceId: string }>(`/api/invites/${encodeURIComponent(token)}/accept`, body);
  localStorage.setItem(TOKEN_KEY, jwt);
  setWorkspace(workspaceId);
}

export const getUsage = () => getJSON<UsageReport>("/api/usage");
export const setBudget = (workspaceId: string, monthlyBudgetUsd: number) =>
  call<{ monthlyBudgetUsd: number }>(`/api/workspaces/${workspaceId}`, "PATCH", { monthlyBudgetUsd }, "Lưu hạn mức thất bại");
