/** The build retention lifecycle (ADR 0039) on MySQL: the shared operations over its locks. */
import type { BuildReferenceLifecycle } from "@storyshelf/core/adapter/database";
import { lifecycleOver } from "../lifecycle/build-reference-lifecycle.ts";
import { mysqlLifecycle } from "./lifecycle-dialect.ts";
import type { LifecyclePool } from "./lifecycle-transaction.ts";

/** The lifecycle over a mysql2/promise pool; each operation borrows a connection and opens its own transaction. */
export function createBuildReferenceLifecycle(pool: LifecyclePool): BuildReferenceLifecycle {
  return lifecycleOver(mysqlLifecycle(pool));
}
