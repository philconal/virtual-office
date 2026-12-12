import { expect, test } from "vitest";
import type { TaskView } from "./api";
import { chatFromTasks, logFromEvents } from "./history";
import type { OfficeEvent } from "./officeState";

const ev = (eventId: string, type: string, payload: object): OfficeEvent =>
  ({ eventId, type, agentId: "coding", taskId: "t1", ts: "2026-12-12T00:00:00Z", payload });

test("logFromEvents rebuilds the live log", () => {
  const log = logFromEvents([
    ev("1", "TASK_STARTED", { input: "read README" }),
    ev("2", "AGENT_TOOL_STARTED", { tool: "read_file", args: { path: "README.md" } }),
    ev("3", "AGENT_TOOL_COMPLETED", { tool: "read_file", preview: "# x", error: false }),
    ev("4", "AGENT_STATUS_CHANGED", { status: "idle" }),
    ev("5", "AGENT_MESSAGE", { text: "done" }),
  ]);
  expect(log.map((l) => [l.id, l.kind, l.text])).toEqual([
    ["1", "user", "read README"],
    ["2", "tool", 'read_file {"path":"README.md"}'],
    ["5", "agent", "done"],
  ]);
});

test("chatFromTasks pairs input with result", () => {
  const task = (id: string, status: string, extra: Partial<TaskView>): TaskView =>
    ({ id, agentId: "coding", input: `in-${id}`, status, result: null, error: null, createdAt: "", finishedAt: null, ...extra });
  const chat = chatFromTasks([
    task("b", "running", {}),
    task("a", "completed", { result: "out-a" }),
  ]);
  expect(chat.map((c) => [c.role, c.text])).toEqual([["user", "in-a"], ["agent", "out-a"], ["user", "in-b"]]);
  expect(chatFromTasks([task("c", "failed", { error: "boom" })]).at(-1)).toMatchObject({ role: "error", text: "boom" });
});
