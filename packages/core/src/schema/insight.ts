import type { InferRow } from "../db/define-table.ts";
import type { insights, aiUsage, aiBudgetAlerts } from "../db/tables/integration.ts";
/** Insight kinds: a build triage or a project-health digest. */
export type InsightKind = "triage" | "health";

/** Lifecycle of an insight run. */
export type InsightStatus = "pending" | "running" | "done" | "failed";

/** An insight row (result is an opaque, validated JSON string). */
export interface InsightRow extends InferRow<typeof insights> {}

/** One provider call's usage; survives build purge so budgets stay accurate. */
export interface AiUsageRow extends InferRow<typeof aiUsage> {}

/** A budget-threshold alert claim (`id` is `${day}:${threshold}`). */
export interface AiBudgetAlertRow extends InferRow<typeof aiBudgetAlerts> {}
