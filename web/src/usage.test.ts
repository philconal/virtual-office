import { expect, test } from "vitest";
import { affectsUsage, budgetBar } from "./usage";

const report = (totalUsd: number, budgetUsd: number) => ({ totalUsd, budgetUsd, byAgent: {}, byModel: {} });

test("budget bar fills by spend and caps at 100%", () => {
  expect(budgetBar(report(5, 20))).toEqual({ percent: 25, exceeded: false });
  expect(budgetBar(report(30, 20))).toEqual({ percent: 100, exceeded: true });
  expect(budgetBar(report(20, 20)).exceeded).toBe(true);
});

test("zero budget is exceeded even before any spend", () =>
  expect(budgetBar(report(0, 0))).toEqual({ percent: 100, exceeded: true }));

test("usage reloads on budget and task-finished events only", () => {
  expect(affectsUsage("BUDGET_EXCEEDED")).toBe(true);
  expect(affectsUsage("TASK_COMPLETED")).toBe(true);
  expect(affectsUsage("TASK_FAILED")).toBe(true);
  expect(affectsUsage("AGENT_MESSAGE")).toBe(false);
});
