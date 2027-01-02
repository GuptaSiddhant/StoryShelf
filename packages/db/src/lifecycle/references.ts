/** Statements on an owner's references and generation that every dialect runs as they are. */
import type { BuildReferenceOwner } from "@storyshelf/core/adapter/database";
import { sql, type SQL } from "drizzle-orm";
import type { LifecycleTx } from "./dialect.ts";

/** The condition that names one owner's rows in `build_references` and `build_reference_generations`. */
export function ownedBy(owner: BuildReferenceOwner): SQL {
  return sql`project_id = ${owner.projectId} AND owner_type = ${owner.type} AND owner_id = ${owner.id}`;
}

/** `a, b, c` as bound parameters, for an `IN` list or a row of values; never called with none. */
export function valueList(values: readonly string[]): SQL {
  return sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
}

/** Every reference mutation advances the owner's fence, which the transaction already holds. */
export async function advance(tx: LifecycleTx, owner: BuildReferenceOwner): Promise<void> {
  await tx.run(
    sql`UPDATE build_reference_generations SET generation = generation + 1 WHERE ${ownedBy(owner)}`,
  );
}

/** Drop every reference the owner holds; true when there was one. The caller advances the fence. */
export async function releaseReferences(
  tx: LifecycleTx,
  owner: BuildReferenceOwner,
): Promise<boolean> {
  return (await tx.remove(sql`DELETE FROM build_references WHERE ${ownedBy(owner)}`)) > 0;
}

/**
 * The order every dialect locks owners in, whatever order the caller listed them in, so two writers
 * that touch the same owners wait for each other instead of deadlocking.
 */
export function inLockOrder<T>(
  items: readonly T[],
  ownerOf: (item: T) => BuildReferenceOwner,
): T[] {
  const key = (item: T): string => ownerKey(ownerOf(item));
  return items.toSorted((left, right) => key(left).localeCompare(key(right)));
}

/** One owner as text: the same key is the same owner. */
export function ownerKey({ projectId, type, id }: BuildReferenceOwner): string {
  return JSON.stringify([projectId, type, id]);
}
