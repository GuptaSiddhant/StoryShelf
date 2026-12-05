import type { Logger } from "pino";
import { DeliveryLogModel } from "../models/delivery-log.ts";
import { WebhookModel, type WebhookTables } from "../models/webhook.ts";
import type { Webhook } from "../schema/webhook.ts";
import type { SecretInput } from "../utils/encrypt.ts";
import { matchesEvent } from "../utils/event-match.ts";
import { hmacSha256 } from "../utils/hash.ts";
import { HttpError, httpStatus } from "../utils/http.ts";
import type { DatabaseAdapter } from "./database.ts";

/**
 * Deliver an event to every subscribed webhook of a project.
 *
 * @param db - Database adapter for loading subscriptions.
 * @param tables - Webhook table handles.
 * @param projectId - Project whose webhooks receive the event.
 * @param event - Event name (e.g. "baseline:created").
 * @param data - Event payload.
 * @param secret - Server secret for decrypting webhook secrets (in memory only).
 * @param logger - Optional logger for per-delivery outcomes.
 */
export async function emitWebhookEvent(
  db: DatabaseAdapter,
  tables: WebhookTables,
  projectId: string,
  event: string,
  data: Record<string, unknown>,
  secret: SecretInput,
  logger?: Logger,
): Promise<void> {
  const webhookModel = new WebhookModel(db, tables, secret);
  const webhooks = await webhookModel.list(projectId);
  const eventPayload: WebhookEvent = {
    event,
    projectId,
    data,
    timestamp: new Date().toISOString(),
  };

  await Promise.allSettled(
    webhooks.map(async (webhook) => {
      if (!matchesEvent(WebhookModel.eventsOf(webhook), event, data)) {
        return;
      }
      await deliverToWebhook(webhookModel, webhook, eventPayload, logger, new DeliveryLogModel(db));
    }),
  );
}

/** Decrypt, send, and log one webhook delivery (failures stay non-fatal). */
async function deliverToWebhook(
  webhookModel: WebhookModel,
  webhook: Webhook,
  eventPayload: WebhookEvent,
  logger: Logger | undefined,
  log: DeliveryLogModel,
): Promise<void> {
  let plaintext: string;
  try {
    plaintext = webhookModel.decryptSecret(webhook);
  } catch {
    // Undecryptable secret (e.g. rotated server SHELF_SECRET) — skip, don't leak
    logger?.warn({ webhookId: webhook.id }, "skipping webhook with undecryptable secret");
    return;
  }
  await sendAndRecord(webhook, { plaintext, eventPayload, logger, log });
}

/** Send one event and log the outcome; the log is best effort and never changes the send. */
async function sendAndRecord(
  webhook: Webhook,
  what: {
    plaintext: string;
    eventPayload: WebhookEvent;
    logger: Logger | undefined;
    log: DeliveryLogModel;
  },
): Promise<void> {
  const { plaintext, eventPayload, logger, log } = what;
  try {
    // A non-2xx answer throws HttpError, so only a delivery the subscriber accepted is "delivered".
    await sendWebhook(webhook.url, plaintext, eventPayload, logger);
    logger?.info({ webhookId: webhook.id, host: hostOf(webhook.url) }, "webhook delivered");
    await log.recordQuietly(logEntry(webhook, eventPayload, null), logger);
  } catch (error) {
    await log.recordQuietly(logEntry(webhook, eventPayload, error), logger);
    // Webhook delivery failures are non-fatal
    logger?.warn(
      { webhookId: webhook.id, host: hostOf(webhook.url), err: error },
      "webhook delivery failed",
    );
  }
}

/** The delivery log row of one send (#1527): an error means it failed; never the body or the URL. */
function logEntry(
  webhook: Webhook,
  event: WebhookEvent,
  error: unknown,
): Parameters<DeliveryLogModel["record"]>[0] {
  const failed = error !== null;
  return {
    projectId: webhook.projectId,
    targetKind: "webhook",
    targetId: webhook.id,
    event: event.event,
    outcome: failed ? "failed" : "delivered",
    httpStatus: error instanceof HttpError ? error.status : null,
    error: failed ? error : undefined,
  };
}

/** Outbound webhook payload delivered to subscribers. */
export interface WebhookEvent {
  event: string;
  projectId: string;
  data: Record<string, unknown>;
  timestamp: string;
}

/** Hostname of a webhook URL for logs (never the full URL — may carry secrets). */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "[invalid-url]";
  }
}

/**
 * POST one event through `httpStatus` (default timeout and retry policy). The signature covers the
 * exact body string, and `json` serializes the event with the same `JSON.stringify`.
 */
async function sendWebhook(
  url: string,
  secret: string,
  event: WebhookEvent,
  logger: Logger | undefined,
): Promise<void> {
  await httpStatus(url, {
    method: "POST",
    json: event,
    destination: "project",
    headers: {
      "X-StoryShelf-Event": event.event,
      "X-StoryShelf-Signature": hmacSha256(secret, JSON.stringify(event)),
    },
    ...(logger ? { logger } : {}),
  });
}
