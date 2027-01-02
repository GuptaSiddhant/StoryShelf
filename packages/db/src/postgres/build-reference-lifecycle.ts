/** The build retention lifecycle (ADR 0039) on Postgres: the shared operations over its locks. */
import type { BuildReferenceLifecycle } from "@storyshelf/core/adapter/database";
import { lifecycleOver } from "../lifecycle/build-reference-lifecycle.ts";
import { postgresLifecycle } from "./lifecycle-dialect.ts";

/** The lifecycle over a Drizzle Postgres database (any driver); each operation opens its own transaction. */
export function createBuildReferenceLifecycle(database: unknown): BuildReferenceLifecycle {
  return lifecycleOver(postgresLifecycle(database));
}
