import { describe, expect, it } from "vitest";
import { initState, reduce, seatFor, type OfficeEvent } from "./officeState";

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
  });

  it("returns undefined when there are more agents than seats", () => {
    expect(seatFor(5, "idle", seats)).toBeUndefined();
  });
});
