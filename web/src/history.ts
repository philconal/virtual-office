import type { TaskView } from "./api";
import { entry, type LogEntry, type OfficeEvent } from "./officeState";

export type ChatItem = { role: "user" | "agent" | "error"; text: string; taskId: string };

export const ACTIVE = ["queued", "running", "waiting_approval"];

export const logFromEvents = (events: OfficeEvent[]): LogEntry[] => events.flatMap((e) => entry(e) ?? []);

export function chatFromTasks(tasks: TaskView[]): ChatItem[] {
  return [...tasks].reverse().flatMap((t): ChatItem[] => {
    const user: ChatItem = { role: "user", text: t.input, taskId: t.id };
    if (t.status === "completed") return [user, { role: "agent", text: t.result ?? "", taskId: t.id }];
    if (t.status === "failed") return [user, { role: "error", text: t.error ?? "Task thất bại", taskId: t.id }];
    if (t.status === "cancelled") return [user, { role: "error", text: "Đã huỷ", taskId: t.id }];
    return [user];
  });
}

export const withFirstPage = (page: TaskView[], old: TaskView[]): TaskView[] =>
  [...page, ...old.filter((t) => !page.some((p) => p.id === t.id))];

export const durationLabel = (t: TaskView): string => {
  if (!t.finishedAt) return "—";
  const s = Math.max(0, Math.round((Date.parse(t.finishedAt) - Date.parse(t.createdAt)) / 1000));
  return s < 60 ? `${s} giây` : `${Math.floor(s / 60)} phút ${s % 60} giây`;
};

export async function eventsAfter(load: (after: number) => Promise<OfficeEvent[]>, pageSize: number, after = 0): Promise<OfficeEvent[]> {
  const all: OfficeEvent[] = [];
  for (;;) {
    const page = await load(after);
    all.push(...page);
    const last = Number(page.at(-1)?.eventId);
    if (page.length < pageSize || Number.isNaN(last)) return all;
    after = last;
  }
}
