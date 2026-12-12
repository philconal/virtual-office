import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connectEvents, createConnection, decideApproval, eventsUrl, getAgents, login, sendTask, TOKEN_KEY, WORKSPACE_KEY } from "./api";

let store: Map<string, string>;
let logouts: number;
let sockets: FakeSocket[];

class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) { sockets.push(this); }
  close() { this.onclose?.(); }
}

const reply = (status: number, body: unknown = {}) =>
  vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  store = new Map();
  logouts = 0;
  sockets = [];
  const win = new EventTarget();
  win.addEventListener("vo:logout", () => logouts++);
  vi.stubGlobal("window", win);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  vi.stubGlobal("location", { protocol: "http:", host: "localhost:5173" });
  vi.stubGlobal("WebSocket", FakeSocket);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("eventsUrl encodes the token", () =>
  expect(eventsUrl({ protocol: "https:", host: "x.dev" }, "a b")).toBe("wss://x.dev/ws?token=a%20b"));

test("login stores the token", async () => {
  vi.stubGlobal("fetch", reply(200, { token: "t", expiresAt: "2026-12-12T12:00:00Z" }));
  await login("a@b.c", "secret123");
  expect(store.get(TOKEN_KEY)).toBe("t");
});

test("login 401 throws Vietnamese message", async () => {
  vi.stubGlobal("fetch", reply(401, { error: "Sai email hoặc mật khẩu" }));
  await expect(login("a@b.c", "wrong")).rejects.toThrow("Sai email hoặc mật khẩu");
  expect(store.has(TOKEN_KEY)).toBe(false);
});

test("401 on an API call logs out", async () => {
  store.set(TOKEN_KEY, "t");
  vi.stubGlobal("fetch", reply(401));
  await expect(getAgents()).rejects.toThrow();
  expect(store.has(TOKEN_KEY)).toBe(false);
  expect(logouts).toBe(1);
});

test("sendTask sends the bearer token", async () => {
  store.set(TOKEN_KEY, "t");
  const fetch = reply(202, { taskId: "x" });
  vi.stubGlobal("fetch", fetch);
  await sendTask("coding", "hi");
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("/api/agents/coding/tasks");
  expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer t");
});

test("decideApproval posts decision and reason", async () => {
  store.set(TOKEN_KEY, "t");
  const fetch = reply(200);
  vi.stubGlobal("fetch", fetch);
  await decideApproval("a1", "reject", "không phải repo này");
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("/api/approvals/a1");
  expect(init?.method).toBe("POST");
  expect(JSON.parse(init?.body as string)).toEqual({ decision: "reject", reason: "không phải repo này" });
});

test("decideApproval 409 throws a short message", async () => {
  store.set(TOKEN_KEY, "t");
  vi.stubGlobal("fetch", reply(409, { error: "already decided" }));
  await expect(decideApproval("a1", "approve")).rejects.toThrow("Yêu cầu này đã được xử lý");
});

test("createConnection shows the server error for an invalid token", async () => {
  store.set(TOKEN_KEY, "t");
  const fetch = reply(400, { error: "Token GitHub không hợp lệ" });
  vi.stubGlobal("fetch", fetch);
  await expect(createConnection({ name: "gh", token: "ghp_bad" })).rejects.toThrow("Token GitHub không hợp lệ");
  expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual({ kind: "github", name: "gh", token: "ghp_bad" });
});

test("closed socket with expired token logs out instead of reconnecting", async () => {
  vi.useFakeTimers();
  store.set(TOKEN_KEY, "t");
  const fetch = reply(401);
  vi.stubGlobal("fetch", fetch);
  connectEvents("t", () => {}, () => {});
  expect(sockets[0].url).toBe("ws://localhost:5173/ws?token=t");
  sockets[0].onclose?.();
  await vi.waitFor(() => expect(logouts).toBe(1));
  expect(fetch.mock.calls[0][0]).toBe("/api/me");
  expect(store.has(TOKEN_KEY)).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(sockets).toHaveLength(1);
});

test("closed socket with a valid token reconnects after 2 s", async () => {
  vi.useFakeTimers();
  store.set(TOKEN_KEY, "t");
  vi.stubGlobal("fetch", reply(200, { email: "a@b.c" }));
  connectEvents("t", () => {}, () => {});
  sockets[0].onclose?.();
  await vi.advanceTimersByTimeAsync(1999);
  expect(sockets).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(sockets).toHaveLength(2);
  expect(logouts).toBe(0);
});

test("dispose while /api/me is pending does not reconnect", async () => {
  vi.useFakeTimers();
  store.set(TOKEN_KEY, "t");
  let answer!: (r: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
  vi.stubGlobal("fetch", fetch);
  const dispose = connectEvents("t", () => {}, () => {});
  sockets[0].onclose?.();
  expect(fetch).toHaveBeenCalledTimes(1);
  dispose();
  answer(new Response("{}", { status: 200 }));
  await vi.advanceTimersByTimeAsync(2000);
  expect(sockets).toHaveLength(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("dispose clears the pending reconnect timer", async () => {
  vi.useFakeTimers();
  store.set(TOKEN_KEY, "t");
  vi.stubGlobal("fetch", reply(200, { email: "a@b.c" }));
  const dispose = connectEvents("t", () => {}, () => {});
  sockets[0].onclose?.();
  await vi.advanceTimersByTimeAsync(1000);
  expect(vi.getTimerCount()).toBe(1);
  dispose();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(2000);
  expect(sockets).toHaveLength(1);
});

test("requests carry X-Workspace-Id from localStorage", async () => {
  store.set(TOKEN_KEY, "t");
  store.set(WORKSPACE_KEY, "w1");
  const fetch = reply(200, []);
  vi.stubGlobal("fetch", fetch);
  await getAgents();
  expect((fetch.mock.calls[0][1]?.headers as Record<string, string>)["X-Workspace-Id"]).toBe("w1");
});

test("events url carries workspace", () => {
  store.set(WORKSPACE_KEY, "w 1");
  expect(eventsUrl({ protocol: "http:", host: "x.dev" }, "t")).toBe("ws://x.dev/ws?token=t&workspace=w%201");
});

test("403 shows permission message without logging out", async () => {
  store.set(TOKEN_KEY, "t");
  vi.stubGlobal("fetch", reply(403, { error: "Bạn không có quyền thực hiện thao tác này" }));
  await expect(createConnection({ name: "gh", token: "x" })).rejects.toThrow("Bạn không có quyền thực hiện thao tác này");
  expect(store.get(TOKEN_KEY)).toBe("t");
  expect(logouts).toBe(0);
});

test("closed socket after a 403 stops reconnecting and signals membership loss", async () => {
  vi.useFakeTimers();
  store.set(TOKEN_KEY, "t");
  let lost = 0;
  (window as unknown as EventTarget).addEventListener("vo:membership", () => lost++);
  vi.stubGlobal("fetch", reply(403, { error: "Người dùng chưa có workspace" }));
  connectEvents("t", () => {}, () => {});
  sockets[0].onclose?.();
  await vi.waitFor(() => expect(lost).toBe(1));
  await vi.advanceTimersByTimeAsync(2000);
  expect(sockets).toHaveLength(1);
});
