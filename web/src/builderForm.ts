import { createAgent, updateAgent, type AgentDetail, type AgentInput, type ApprovalMode, type Catalog, type ToolConfig } from "./api";

export type AgentForm = {
  name: string; role: string; avatar: "human" | "robot"; avatarColor: string; systemPrompt: string; model: string;
  temperature: number; deskSeat: string; maxSteps: number; tools: ToolConfig[];
};

export const PROMPT_MAX = 20000;
const MODEL = /^(demo|ollama:[\w.:-]+|anthropic:[\w.-]+)$/;
const SEAT = /^workspace-\d{1,3}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

export const defaultApproval = (tool: { readOnly: boolean }): ApprovalMode => (tool.readOnly ? "auto" : "ask");

export const emptyForm = (): AgentForm => ({
  name: "", role: "", avatar: "human", avatarColor: "#8fa8c8", systemPrompt: "", model: "demo",
  temperature: 0.2, deskSeat: "", maxSteps: 12, tools: [],
});

export const formFromAgent = (a: AgentDetail): AgentForm => ({
  name: a.name, role: a.role, avatar: a.avatar, avatarColor: a.avatarColor, systemPrompt: a.systemPrompt, model: a.model,
  temperature: a.temperature, deskSeat: a.deskSeat ?? "", maxSteps: a.maxSteps, tools: a.tools,
});

export function validate(f: AgentForm, catalog: Catalog, otherAgents = 1): Record<string, string> {
  const e: Record<string, string> = {};
  const name = f.name.trim();
  if (!name || name.length > 60) e.name = "Tên cần 1–60 ký tự";
  if (f.role.length > 120) e.role = "Mô tả tối đa 120 ký tự";
  if (!f.systemPrompt.trim() || f.systemPrompt.length > PROMPT_MAX) e.systemPrompt = `System prompt cần 1–${PROMPT_MAX} ký tự`;
  if (!MODEL.test(f.model.trim())) e.model = "Model không đúng mẫu demo | ollama:<tên> | anthropic:<tên>";
  if (!(f.temperature >= 0 && f.temperature <= 1)) e.temperature = "Temperature trong khoảng 0–1";
  if (!Number.isInteger(f.maxSteps) || f.maxSteps < 1 || f.maxSteps > 50) e.maxSteps = "Số bước là số nguyên 1–50";
  if (f.avatar !== "human" && f.avatar !== "robot") e.avatar = "Avatar là Người hoặc Robot";
  if (!COLOR.test(f.avatarColor)) e.avatarColor = "Màu cần dạng #rrggbb";
  if (f.deskSeat && !SEAT.test(f.deskSeat)) e.deskSeat = "Bàn cần dạng workspace-<n>";
  for (const t of f.tools) {
    const needs = catalog.builtin.find((b) => b.name === t.name)?.requires;
    if (needs && !f.model.startsWith(`${needs}:`)) e.tools = `${t.name} chỉ dùng được với model ${needs}`;
    else if (t.name === "delegate" && otherAgents < 1) e.tools = "delegate cần ít nhất một agent khác";
  }
  return e;
}

export const toInput = (f: AgentForm): AgentInput => ({
  name: f.name.trim(), role: f.role.trim(), avatar: f.avatar, avatarColor: f.avatarColor, systemPrompt: f.systemPrompt,
  model: f.model.trim(), temperature: f.temperature, deskSeat: f.deskSeat || null, maxSteps: f.maxSteps,
  tools: f.tools.map(({ name, approval, connection }) => (connection ? { name, approval, connection } : { name, approval })),
});

export async function save(f: AgentForm, target: { id: string; version: number } | null): Promise<{ agent?: AgentDetail; error?: string }> {
  try {
    return { agent: target ? await updateAgent(target.id, target.version, toInput(f)) : await createAgent(toInput(f)) };
  } catch (err) {
    return { error: (err as Error).message };
  }
}
