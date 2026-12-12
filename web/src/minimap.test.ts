import { expect, test } from "vitest";
import { boundsOf, fromMinimap, MINIMAP_W, toMinimap } from "./minimap";
import type { OfficeEvent } from "./officeState";
import { mergeFeed, timelineText } from "./timeline";

const zones = [{ x: [-4.6, -0.6], z: [-2.5, 3.2] }, { x: [-0.6, 7], z: [-2.5, 3.2] }, { x: [2.4, 7], z: [-9.6, -2.5] }];
const bounds = boundsOf(zones);

test("toMinimap and fromMinimap round-trip", () => {
  expect(toMinimap([bounds.x[0], bounds.z[0]], bounds)).toEqual([0, 0]);
  expect(toMinimap([bounds.x[1], bounds.z[0]], bounds)[0]).toBeCloseTo(MINIMAP_W);
  const [x, z] = fromMinimap(toMinimap([1.3, -4.2], bounds), bounds);
  expect(x).toBeCloseTo(1.3);
  expect(z).toBeCloseTo(-4.2);
});

test("minimap bounds cover all zones", () => {
  for (const z of zones) {
    expect(bounds.x[0]).toBeLessThanOrEqual(z.x[0]);
    expect(bounds.x[1]).toBeGreaterThanOrEqual(z.x[1]);
    expect(bounds.z[0]).toBeLessThanOrEqual(z.z[0]);
    expect(bounds.z[1]).toBeGreaterThanOrEqual(z.z[1]);
  }
});

test("timeline item text per event type", () => {
  const ev = (type: string, payload: object): OfficeEvent => ({ eventId: "1", type, agentId: "coding", taskId: "t", ts: "", payload });
  expect(timelineText(ev("AGENT_TOOL_STARTED", { tool: "read_file" }), "coding")).toBe("🔧 coding · read_file");
  expect(timelineText(ev("TASK_CANCELLED", {}), "coding")).toBe("⛔ coding · đã huỷ");
  expect(timelineText(ev("APPROVAL_DECIDED", { decision: "reject" }), "")).toBe("✖ đã từ chối");
  expect(timelineText(ev("AGENT_STATUS_CHANGED", { status: "idle" }), "coding")).toBeNull();
});

test("mergeFeed orders by real time, not by string", () => {
  const e = (eventId: string, ts: string): OfficeEvent => ({ eventId, type: "TASK_COMPLETED", agentId: "a", taskId: "t", ts, payload: {} });
  const merged = mergeFeed([e("1", "2026-12-12T10:00:00Z")], [e("2", "2026-12-12T10:00:00.1Z"), e("3", "2026-12-12T10:00:00Z")]);
  expect(merged.map((x) => x.eventId)).toEqual(["2", "3", "1"]);
});
