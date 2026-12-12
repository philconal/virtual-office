// Office state on the client: what each agent is doing and what it said, built from runtime events.
export type Status = "idle" | "working" | "waiting";
export type Agent = { id: string; name: string; role: string; avatar: "human" | "robot"; status: Status };
export type LogEntry = { kind: "user" | "agent" | "tool" | "error"; text: string; taskId: string | null; ts: string };
export type PendingApproval = { approvalId: string; tool: string; args: unknown; argsPreview: string };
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

export const PREVIEW_MAX = 2000;
export const argsPreview = (args: unknown) => (JSON.stringify(args ?? {}) ?? "").slice(0, PREVIEW_MAX);

export function withApprovals(state: State, approvals: Approval[]): State {
  const agents = { ...state.agents };
  for (const [id, a] of Object.entries(agents)) {
    const p = approvals.find((x) => x.agentId === id);
    agents[id] = { ...a, pendingApproval: p ? { approvalId: p.id, tool: p.tool, args: p.args, argsPreview: p.argsPreview } : null };
  }
  return { agents };
}

function entry(e: OfficeEvent): LogEntry | null {
  const p = e.payload;
  switch (e.type) {
    case "TASK_STARTED": return { kind: "user", text: p.input, taskId: e.taskId, ts: e.ts };
    case "AGENT_MESSAGE": return { kind: "agent", text: p.text, taskId: e.taskId, ts: e.ts };
    case "AGENT_TOOL_STARTED": return { kind: "tool", text: `${p.tool} ${JSON.stringify(p.args)}`, taskId: e.taskId, ts: e.ts };
    case "AGENT_TOOL_COMPLETED":
      return p.error ? { kind: "error", text: `${p.tool}: ${p.preview}`, taskId: e.taskId, ts: e.ts } : null;
    case "TASK_FAILED": return { kind: "error", text: p.error, taskId: e.taskId, ts: e.ts };
    default: return null;
  }
}

export function reduce(state: State, e: OfficeEvent): State {
  if (e.type === "SNAPSHOT") {
    const agents = { ...state.agents };
    for (const [id, status] of Object.entries(e.payload.agents as Record<string, Status>))
      if (agents[id]) agents[id] = { ...agents[id], status };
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
    next.pendingApproval = { approvalId: p.approvalId, tool: p.tool, args: p.args, argsPreview: argsPreview(p.args) };
    next.status = "waiting";
  }
  const line = entry(e);
  if (line) next.log = [...a.log, line];
  return { agents: { ...state.agents, [a.id]: next } };
}

/** Agent number i works (or waits for approval) at desk workspace-(i+1) and rests in the lounge at lounge-(i+1). */
export function seatFor(i: number, status: Status, seats: Seat[]): Seat | undefined {
  return seats.find((s) => s.id === `${status === "idle" ? "lounge" : "workspace"}-${i + 1}`);
}
