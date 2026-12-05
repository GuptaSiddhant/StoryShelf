/** Retention for the delivery log (#1527): rows past a fixed window are deleted in batches. */
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { Logger } from "../logger.ts";
import { DELIVERY_LOG_RETENTION_DAYS, DeliveryLogModel } from "../models/delivery-log.ts";

/** Delete delivery log rows older than the window (safe from any instance, never run at boot). */
export async function purgeDeliveryLog(
  db: DatabaseAdapter,
  now: Date = new Date(),
  logger?: Logger,
  days: number = DELIVERY_LOG_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(now.getTime() - days * 86_400_000).toISOString();
  const removed = await new DeliveryLogModel(db).purgeBefore(cutoff);
  if (removed > 0) {
    logger?.info({ removed }, "delivery log retention pass complete");
  }
  return removed;
}
