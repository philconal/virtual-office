// Office state on the client: what each agent is doing and what it said, built from runtime events.
export type Status = "idle" | "working" | "waiting";
export const STATUS_LABEL: Record<Status, string> = { idle: "rảnh", working: "đang làm", waiting: "chờ duyệt" };
export type Agent = {
  id: string; name: string; role: string; avatar: "human" | "robot"; status: Status; deskSeat: string | null; avatarColor: string;
};
export type LogEntry = { id: string; kind: "user" | "agent" | "tool" | "error"; text: string; taskId: string | null; ts: string };
export type PendingApproval = { approvalId: string; tool: string; argsPreview: string };
export type Approval = {
  id: string; agentId: string; taskId: string; tool: string; args: unknown; argsPreview: string; createdAt: string;
};
export type AgentView = Agent & { log: LogEntry[]; pendingApproval: PendingApproval | null };
export type State = { agents: Record<string, AgentView> };
export type OfficeEvent = {
  eventId: string; type: string; agentId: string | null; taskId: string | null; ts: string;
  payload: Record<string, any>;
};
export type Seat = { id: string; zone: string; position: number[]; rotationY: number };

export function initState(agents: Agent[]): State {
  return { agents: Object.fromEntries(agents.map((a) => [a.id, { ...a, log: [], pendingApproval: null }])) };
}

const PREVIEW_MAX = 2000;
export const argsPreview = (args: unknown) => (JSON.stringify(args ?? {}) ?? "").slice(0, PREVIEW_MAX);

export function withApprovals(state: State, approvals: Approval[]): State {
  const agents = { ...state.agents };
  for (const [id, a] of Object.entries(agents)) {
    const p = approvals.find((x) => x.agentId === id);
    agents[id] = { ...a, pendingApproval: p ? { approvalId: p.id, tool: p.tool, argsPreview: p.argsPreview } : null };
  }
  return { agents };
}

export function entry(e: OfficeEvent): LogEntry | null {
  const p = e.payload;
  const at = { id: e.eventId, taskId: e.taskId, ts: e.ts };
  switch (e.type) {
    case "TASK_STARTED": return { kind: "user", text: p.input, ...at };
    case "AGENT_MESSAGE": return { kind: "agent", text: p.text, ...at };
    case "AGENT_TOOL_STARTED": return { kind: "tool", text: `${p.tool} ${JSON.stringify(p.args)}`, ...at };
    case "AGENT_TOOL_COMPLETED":
      return p.error ? { kind: "error", text: `${p.tool}: ${p.preview}`, ...at } : null;
    case "TASK_FAILED": return { kind: "error", text: p.error, ...at };
    case "TASK_CANCELLED": return { kind: "error", text: "Task đã bị huỷ", ...at };
    default: return null;
  }
}

export function reduce(state: State, e: OfficeEvent): State {
  if (e.type === "SNAPSHOT") {
    const agents = { ...state.agents };
    for (const [id, v] of Object.entries(e.payload.agents as Record<string, Status | Partial<Agent>>))
      if (agents[id]) agents[id] = { ...agents[id], ...(typeof v === "string" ? { status: v } : v) };
    return { agents };
  }
  if ((e.type === "AGENT_CREATED" || e.type === "AGENT_UPDATED") && e.agentId) {
    const { status: _status, ...fields } = e.payload.agent as Agent;
    const prev = state.agents[e.agentId] ?? { status: "idle", log: [], pendingApproval: null };
    return { agents: { ...state.agents, [e.agentId]: { ...prev, ...fields } } };
  }
  if (e.type === "AGENT_DELETED" && e.agentId) {
    const { [e.agentId]: _, ...agents } = state.agents;
    return { agents };
  }
  if (e.type === "APPROVAL_DECIDED") {
    const a = Object.values(state.agents).find((x) => x.pendingApproval?.approvalId === e.payload.approvalId);
    return a ? { agents: { ...state.agents, [a.id]: { ...a, pendingApproval: null } } } : state;
  }
  const a = e.agentId ? state.agents[e.agentId] : undefined;
  if (!a) return state;
  const next = { ...a };
  if (e.type === "AGENT_STATUS_CHANGED") next.status = e.payload.status;
  if (e.type === "APPROVAL_REQUESTED") {
    const p = e.payload;
    next.pendingApproval = { approvalId: p.approvalId, tool: p.tool, argsPreview: p.argsPreview ?? argsPreview(p.args) };
    next.status = "waiting";
  }
  if (e.type === "TASK_CANCELLED") next.pendingApproval = null;
  const line = entry(e);
  if (line) next.log = [...a.log, line];
  return { agents: { ...state.agents, [a.id]: next } };
}

export function seatFor(agent: Agent, status: Status, seats: Seat[], taken: Set<string>): Seat | undefined {
  if (!agent.deskSeat) return undefined;
  if (status !== "idle") return seats.find((s) => s.id === agent.deskSeat);
  const free = (zone: string) => seats.find((s) => s.zone === zone && !taken.has(s.id));
  return free("lounge") ?? free("meeting_room");
}
