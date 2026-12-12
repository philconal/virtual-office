import { describe, expect, it } from "vitest";
import { initState, reduce, seatFor, withApprovals, type OfficeEvent } from "./officeState";

const agents = [
  { id: "assistant", name: "Conal Assistant", role: "lead", avatar: "robot" as const, status: "idle" as const },
  { id: "coding", name: "Coding Agent", role: "code", avatar: "human" as const, status: "working" as const },
];
const ev = (type: string, agentId: string | null, payload: object = {}, taskId = "t1"): OfficeEvent => ({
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
});

describe("seatFor", () => {
  const seats = [
    { id: "lounge-1", zone: "lounge", position: [1, 0, 1], rotationY: 0 },
    { id: "lounge-2", zone: "lounge", position: [2, 0, 2], rotationY: 0 },
    { id: "workspace-1", zone: "workspace", position: [5, 0, 5], rotationY: 3 },
    { id: "workspace-2", zone: "workspace", position: [6, 0, 6], rotationY: 3 },
  ];

  it("sends working agents to their desk and idle ones to the lounge", () => {
    expect(seatFor(1, "working", seats)?.id).toBe("workspace-2");
    expect(seatFor(1, "idle", seats)?.id).toBe("lounge-2");
    expect(seatFor(1, "waiting", seats)?.id).toBe("workspace-2");
  });

  it("returns undefined when there are more agents than seats", () => {
    expect(seatFor(5, "idle", seats)).toBeUndefined();
  });
});
