import { afterEach, expect, test, vi } from "vitest";
import type { Catalog } from "./api";
import { defaultApproval, emptyForm, save, toInput, validate } from "./builderForm";

const catalog: Catalog = {
  builtin: [
    { name: "read_file", description: "Đọc file", readOnly: true, requires: null },
    { name: "web_search", description: "Tìm kiếm web", readOnly: true, requires: "anthropic" },
    { name: "delegate", description: "Giao việc", readOnly: false, requires: null },
  ],
  connections: [{ id: "c1", name: "gh", kind: "github", tools: [{ name: "github.create_issue", description: "Tạo issue", readOnly: false }] }],
};
const valid = { ...emptyForm(), name: "Docs Agent", systemPrompt: "Bạn đọc tài liệu.", model: "ollama:qwen3" };

afterEach(() => vi.unstubAllGlobals());

test("write tools default to ask", () => {
  expect(defaultApproval(catalog.connections[0].tools[0])).toBe("ask");
  expect(defaultApproval(catalog.builtin[2])).toBe("ask");
  expect(defaultApproval(catalog.builtin[0])).toBe("auto");
});

test("validate mirrors server rules", () => {
  expect(validate(valid, catalog)).toEqual({});
  const e = validate({ ...valid, name: "  ", systemPrompt: "x".repeat(20001), tools: [{ name: "web_search", approval: "auto" }] }, catalog);
  expect(Object.keys(e).sort()).toEqual(["name", "systemPrompt", "tools"]);
  expect(e.tools).toContain("web_search");
  expect(validate({ ...valid, model: "anthropic:claude-sonnet-5-5", tools: [{ name: "web_search", approval: "auto" }] }, catalog)).toEqual({});
  expect(Object.keys(validate({ ...valid, model: "gpt:x", temperature: 1.5, maxSteps: 0, deskSeat: "desk-1" }, catalog)).sort())
    .toEqual(["deskSeat", "maxSteps", "model", "temperature"]);
});

test("toInput keeps tool connection ids", () => {
  const input = toInput({ ...valid, deskSeat: "", tools: [{ name: "read_file", approval: "auto" }, { name: "github.create_issue", approval: "ask", connection: "c1" }] });
  expect(input.tools).toEqual([{ name: "read_file", approval: "auto" }, { name: "github.create_issue", approval: "ask", connection: "c1" }]);
  expect(input.deskSeat).toBeNull();
});

test("save on deleted agent shows 'Agent không còn tồn tại'", async () => {
  vi.stubGlobal("localStorage", { getItem: () => "t", setItem: () => {}, removeItem: () => {} });
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ error: "no agent coding" }), { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  expect(await save(valid, { id: "coding", version: 3 })).toEqual({ error: "Agent không còn tồn tại" });
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("/api/agents/coding");
  expect(init?.method).toBe("PUT");
  expect((init?.headers as Record<string, string>)["If-Match"]).toBe("3");
});
