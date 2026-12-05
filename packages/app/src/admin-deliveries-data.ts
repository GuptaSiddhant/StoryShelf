import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { failedDeliveries, failedDeliveryCount, type FailedDelivery } from "@storyshelf/core/jobs";
import {
  BuildModel,
  GitRepositoryLinkModel,
  NotificationChannelModel,
  ProjectModel,
  WebhookModel,
} from "@storyshelf/core/models";
import { redactSecrets, redactUrlForLog } from "@storyshelf/core/utils";
import type { AdminDeliveriesView, FailedDeliveryView } from "./pages/admin-deliveries.tsx";

/** Rows the first view of the failed deliveries shows before "Show all". */
export const TOP_DELIVERIES = 10;
/** Rows per page of the full list. */
export const DELIVERIES_PAGE_SIZE = 25;

/** The host of a URL, or null when it does not parse. Never the path, query or credentials. */
function hostOf(url: string): string | null {
  try {
    return new URL(redactUrlForLog(url)).host;
  } catch {
    return null;
  }
}

interface Lookups {
  names: ReadonlyMap<string, string>;
  projects: ReadonlyMap<string, { name: string; slug: string }>;
}

interface TargetInfo {
  label: string;
  host: string | null;
  projectId: string | null;
}

async function webhookTarget(db: DatabaseAdapter, row: FailedDelivery): Promise<TargetInfo> {
  const hook = row.projectId
    ? await new WebhookModel(db).get(row.projectId, row.targetId ?? "")
    : null;
  return { label: "Webhook", host: hook ? hostOf(hook.url) : null, projectId: row.projectId };
}

async function linkTarget(db: DatabaseAdapter, row: FailedDelivery): Promise<TargetInfo> {
  const link = await new GitRepositoryLinkModel(db).get(row.targetId ?? "");
  return { label: "Git link", host: link?.host ?? null, projectId: row.projectId };
}

async function channelTarget(
  db: DatabaseAdapter,
  row: FailedDelivery,
  names: ReadonlyMap<string, string>,
): Promise<TargetInfo> {
  const channel = row.targetId ? await new NotificationChannelModel(db).get(row.targetId) : null;
  const build = row.buildId ? await new BuildModel(db).get(row.buildId) : null;
  const provider = channel?.provider ?? "";
  return {
    label: names.get(provider) ?? (provider || "Channel"),
    host: null,
    projectId: channel?.projectId ?? build?.projectId ?? null,
  };
}

/** What a row's target is called, its host when it has one, and the project it belongs to. */
async function describeTarget(
  db: DatabaseAdapter,
  row: FailedDelivery,
  lookups: Lookups,
): Promise<TargetInfo> {
  if (row.kind === "webhook") {
    return await webhookTarget(db, row);
  }
  return row.kind === "git-link"
    ? await linkTarget(db, row)
    : await channelTarget(db, row, lookups.names);
}

async function toView(
  db: DatabaseAdapter,
  row: FailedDelivery,
  lookups: Lookups,
): Promise<FailedDeliveryView> {
  const target = await describeTarget(db, row, lookups);
  return {
    id: row.id,
    kind: target.label,
    project: target.projectId ? (lookups.projects.get(target.projectId) ?? null) : null,
    host: target.host,
    at: row.at,
    attempts: row.attempts,
    httpStatus: row.httpStatus,
    error: row.error === null ? null : redactSecrets(row.error),
  };
}

/** The failed-deliveries card: the top {@link TOP_DELIVERIES}, or a page of all of them. */
export async function adminDeliveriesView(
  db: DatabaseAdapter,
  now: Date,
  page: number | null,
  names: ReadonlyMap<string, string>,
): Promise<AdminDeliveriesView["failed"]> {
  const size = page === null ? TOP_DELIVERIES : DELIVERIES_PAGE_SIZE;
  const current = page ?? 1;
  const { total, rows } = await failedDeliveries(db, now, {
    limit: size,
    offset: (current - 1) * size,
  });
  const projects = new Map(
    (await new ProjectModel(db).list()).map((p) => [p.id, { name: p.name, slug: p.slug }]),
  );
  const views = await Promise.all(
    rows.map(async (row) => await toView(db, row, { names, projects })),
  );
  return { total, rows: views, page: current, pageSize: size, all: page !== null };
}

/** The Overview tile's figure: failures in the last 24 hours. */
export async function deliveriesSummary(
  db: DatabaseAdapter,
  now: Date,
): Promise<{ failed24h: number }> {
  return { failed24h: await failedDeliveryCount(db, now) };
}
