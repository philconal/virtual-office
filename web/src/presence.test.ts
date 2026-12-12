import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { interpolate, reducePresence, throttle10Hz } from "./presence";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("throttle sends at most 10 per second", () => {
  const send = vi.fn();
  const t = throttle10Hz(send);
  for (let ms = 0; ms < 1000; ms++) {
    t(ms);
    if (ms < 999) vi.advanceTimersByTime(1);
  }
  expect(send).toHaveBeenCalledTimes(10);
  vi.advanceTimersByTime(200);
  expect(send).toHaveBeenLastCalledWith(999);
});

test("interpolate reaches target in 100 ms", () => {
  const a = { x: 0, z: 0, rotY: 0 }, b = { x: 2, z: -4, rotY: 1 };
  expect(interpolate(a, b, 0)).toEqual(a);
  expect(interpolate(a, b, 0.5)).toEqual({ x: 1, z: -2, rotY: 0.5 });
  expect(interpolate(a, b, 100 / 100)).toEqual(b);
  expect(interpolate(a, b, 5)).toEqual(b);
});

test("presence reducer follows USER_PRESENCE, USER_LEFT and SNAPSHOT.users", () => {
  const u = { userId: "u1", displayName: "A", avatarColor: "#fff", x: 1, z: 2, rotY: 0 };
  const ev = (type: string, payload: any) => ({ eventId: "presence", type, agentId: null, taskId: null, ts: "", payload });
  let s = reducePresence({}, ev("USER_PRESENCE", u));
  expect(s.u1.x).toBe(1);
  s = reducePresence(s, ev("USER_LEFT", { userId: "u1" }));
  expect(s).toEqual({});
  expect(reducePresence({}, ev("SNAPSHOT", { agents: {}, users: [u] })).u1.displayName).toBe("A");
});
