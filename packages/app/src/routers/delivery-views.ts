/** The delivery log as the project settings tabs read it (#1527): one query per target. */
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { DeliveryLogModel } from "@storyshelf/core/models";
import type { DeliveryTargetKind } from "@storyshelf/core/schema";
import type { DeliveryView } from "../pages/delivery-log.tsx";

/** The last page of attempts of each target, keyed by target id. */
export async function loadDeliveryViews(
  db: DatabaseAdapter,
  projectId: string,
  targetKind: DeliveryTargetKind,
  targetIds: readonly string[],
): Promise<Map<string, DeliveryView[]>> {
  const model = new DeliveryLogModel(db);
  const entries = await Promise.all(
    targetIds.map(async (targetId) => {
      const { rows } = await model.deliveriesFor({ projectId, targetKind, targetId });
      const views: DeliveryView[] = rows.map((row) => ({
        id: row.id,
        at: row.createdAt,
        event: row.event,
        outcome: row.outcome,
        httpStatus: row.httpStatus,
        error: row.error,
      }));
      return [targetId, views] as const;
    }),
  );
  return new Map(entries);
}
