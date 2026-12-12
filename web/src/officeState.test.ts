import { describe, expect, it } from "vitest";
import { initState, reduce, seatFor, withApprovals, type Agent, type OfficeEvent } from "./officeState";

const agents: Agent[] = [
  { id: "assistant", name: "Conal Assistant", role: "lead", avatar: "robot", status: "idle", deskSeat: "workspace-1", avatarColor: "#8fa8c8" },
  { id: "coding", name: "Coding Agent", role: "code", avatar: "human", status: "working", deskSeat: "workspace-2", avatarColor: "#8fa8c8" },
];
const ev = (type: string, agentId: string | null, payload: object = {}, taskId: string | null = "t1"): OfficeEvent => ({
  eventId: Math.random().toString(), type, agentId, taskId, ts: "2026-12-11T00:00:00Z", payload,
});

describe("reduce", () => {
  it("starts from the agents the API returned", () => {
    const s = initState(agents);
    expect(s.agents.coding.status).toBe("working");
    expect(s.agents.coding.log).toEqual([]);
  });

  it("applies a snapshot", () => {
    const s = reduce(initState(agents), ev("SNAPSHOT", null, { agents: { assistant: "working", coding: "idle" } }));
    expect(s.agents.assistant.status).toBe("working");
    expect(s.agents.coding.status).toBe("idle");
  });

  it("builds a conversation log from task events", () => {
    let s = initState(agents);
    for (const e of [
      ev("TASK_STARTED", "coding", { input: "read README" }),
      ev("AGENT_TOOL_STARTED", "coding", { tool: "read_file", args: { path: "README.md" } }),
      ev("AGENT_TOOL_COMPLETED", "coding", { tool: "read_file", preview: "# x", error: false }),
      ev("AGENT_MESSAGE", "coding", { text: "It is a 3D office." }),
      ev("TASK_FAILED", "coding", { error: "boom" }),
    ]) s = reduce(s, e);
    expect(s.agents.coding.log.map((l) => [l.kind, l.text])).toEqual([
      ["user", "read README"],
      ["tool", 'read_file {"path":"README.md"}'],
      ["agent", "It is a 3D office."],
      ["error", "boom"],
    ]);
  });

  it("shows a tool error but not a tool success", () => {
    const s = reduce(initState(agents), ev("AGENT_TOOL_COMPLETED", "coding", { tool: "grep", preview: "bad regex", error: true }));
    expect(s.agents.coding.log).toEqual([expect.objectContaining({ kind: "error", text: "grep: bad regex" })]);
  });

  it("tracks status changes and ignores events for unknown agents", () => {
    let s = reduce(initState(agents), ev("AGENT_STATUS_CHANGED", "assistant", { status: "working" }));
    expect(s.agents.assistant.status).toBe("working");
    s = reduce(s, ev("AGENT_MESSAGE", "ghost", { text: "boo" }));
    expect(Object.keys(s.agents)).toEqual(["assistant", "coding"]);
  });

  it("APPROVAL_REQUESTED sets pendingApproval and waiting", () => {
    const args = { owner: "o", repo: "r", pullNumber: 1 };
    const s = reduce(initState(agents), ev("APPROVAL_REQUESTED", "coding", { approvalId: "a1", tool: "github.create_pull_request_review", args }));
    expect(s.agents.coding.status).toBe("waiting");
    expect(s.agents.coding.pendingApproval).toEqual({
      approvalId: "a1", tool: "github.create_pull_request_review", argsPreview: JSON.stringify(args),
    });
  });

  it("APPROVAL_REQUESTED uses the server preview when large args are omitted", () => {
    const s = reduce(initState(agents), ev("APPROVAL_REQUESTED", "coding", { approvalId: "a2", tool: "github.x", argsPreview: "{\"diff\":\"…" }));
    expect(s.agents.coding.pendingApproval?.argsPreview).toBe("{\"diff\":\"…");
  });

  it("APPROVAL_DECIDED clears pendingApproval", () => {
    let s = reduce(initState(agents), ev("APPROVAL_REQUESTED", "coding", { approvalId: "a1", tool: "github.x", args: {} }));
    s = reduce(s, ev("APPROVAL_DECIDED", "coding", { approvalId: "other", decision: "approve" }));
    expect(s.agents.coding.pendingApproval?.approvalId).toBe("a1");
    s = reduce(s, ev("APPROVAL_DECIDED", null, { approvalId: "a1", decision: "approve" }));
    expect(s.agents.coding.pendingApproval).toBeNull();
  });

  it("TASK_CANCELLED clears the approval card and logs the cancel", () => {
    let s = reduce(initState(agents), ev("APPROVAL_REQUESTED", "coding", { approvalId: "a1", tool: "github.x", args: {} }));
    s = reduce(s, ev("TASK_CANCELLED", "coding"));
    s = reduce(s, ev("AGENT_STATUS_CHANGED", "coding", { status: "idle" }));
    expect(s.agents.coding.pendingApproval).toBeNull();
    expect(s.agents.coding.status).toBe("idle");
    expect(s.agents.coding.log).toEqual([expect.objectContaining({ kind: "error", text: "Task đã bị huỷ" })]);
  });

  it("args preview is truncated to 2000 chars in the card model", () => {
    const diff = "x".repeat(1_000_000);
    const s = reduce(initState(agents), ev("APPROVAL_REQUESTED", "coding", { approvalId: "a1", tool: "github.x", args: { diff } }));
    const card = s.agents.coding.pendingApproval!;
    expect(card.argsPreview).toHaveLength(2000);
    expect(card.argsPreview.startsWith('{"diff":"xxx')).toBe(true);
  });

  it("seeds pending approvals from the API and drops stale ones", () => {
    let s = reduce(initState(agents), ev("APPROVAL_REQUESTED", "assistant", { approvalId: "old", tool: "github.x", args: {} }));
    s = withApprovals(s, [
      { id: "a2", agentId: "coding", taskId: "t1", tool: "github.y", args: { a: 1 }, argsPreview: '{"a":1}', createdAt: "2026-12-12T00:00:00Z" },
    ]);
    expect(s.agents.assistant.pendingApproval).toBeNull();
    expect(s.agents.coding.pendingApproval).toEqual({ approvalId: "a2", tool: "github.y", argsPreview: '{"a":1}' });
  });

  it("AGENT_CREATED adds, AGENT_UPDATED merges, AGENT_DELETED removes", () => {
    const docs = { id: "docs", name: "Docs Agent", role: "docs", avatar: "human", status: "idle", deskSeat: "workspace-4", avatarColor: "#123456" };
    let s = reduce(initState(agents), ev("AGENT_CREATED", "docs", { agent: docs }, null));
    expect(s.agents.docs).toEqual({ ...docs, log: [], pendingApproval: null });
    s = reduce(s, ev("AGENT_UPDATED", "docs", { agent: { ...docs, status: "working" } }));
    expect(s.agents.docs.status).toBe("idle");
    s = reduce(s, ev("TASK_STARTED", "docs", { input: "hi" }));
    s = reduce(s, ev("AGENT_UPDATED", "docs", { agent: { ...docs, name: "Tài liệu", deskSeat: null } }));
    expect(s.agents.docs).toMatchObject({ name: "Tài liệu", deskSeat: null, log: [expect.objectContaining({ text: "hi" })] });
    s = reduce(s, ev("AGENT_DELETED", "docs"));
    expect(Object.keys(s.agents)).toEqual(["assistant", "coding"]);
  });
});

describe("seatFor", () => {
  const seat = (id: string) => ({ id, zone: id.replace(/-\d+$/, ""), position: [0, 0, 0], rotationY: 0 });
  const seats = ["lounge-1", "lounge-2", "workspace-1", "workspace-2", "workspace-4", "meeting_room-1", "meeting_room-2"].map(seat);
  const agent = (id: string, deskSeat: string | null): Agent =>
    ({ id, name: id, role: "", avatar: "human", status: "idle", deskSeat, avatarColor: "#8fa8c8" });

  it("working agent sits at its deskSeat", () => {
    expect(seatFor(agent("docs", "workspace-4"), "working", seats, new Set())?.id).toBe("workspace-4");
    expect(seatFor(agent("docs", "workspace-4"), "waiting", seats, new Set(["workspace-4"]))?.id).toBe("workspace-4");
  });

  it("idle agents take free lounge seats in id order, then meeting seats", () => {
    const taken = new Set<string>();
    const ids = ["a", "b", "c", "d"].map((id, i) => {
      const s = seatFor(agent(id, `workspace-${i + 1}`), "idle", seats, taken);
      if (s) taken.add(s.id);
      return s?.id;
    });
    expect(ids).toEqual(["lounge-1", "lounge-2", "meeting_room-1", "meeting_room-2"]);
    expect(seatFor(agent("e", "workspace-9"), "idle", seats, taken)).toBeUndefined();
  });

  it("agent without desk stands in reception", () => {
    expect(seatFor(agent("x", null), "idle", seats, new Set())).toBeUndefined();
    expect(seatFor(agent("x", null), "working", seats, new Set())).toBeUndefined();
  });
});
