export type UsageReport = { totalUsd: number; budgetUsd: number; byAgent: Record<string, number>; byModel: Record<string, number> };

export const budgetBar = (r: UsageReport) => ({
  percent: r.budgetUsd > 0 ? Math.min(100, (r.totalUsd / r.budgetUsd) * 100) : 100,
  exceeded: r.totalUsd >= r.budgetUsd,
});

export const affectsUsage = (type: string) => ["BUDGET_EXCEEDED", "TASK_COMPLETED", "TASK_FAILED"].includes(type);
