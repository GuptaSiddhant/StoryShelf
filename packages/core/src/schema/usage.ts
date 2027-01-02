import type { InferRow } from "../db/define-table.ts";
import type { buildPackageUsage } from "../db/tables/build-content.ts";
import type { projectLinks } from "../db/tables/project.ts";
/** A link from a downstream project to the upstream project that publishes a package it consumes. */
export interface ProjectLink extends InferRow<typeof projectLinks> {}

/** A dependency package a story file reaches in a build. */
export interface BuildPackageUsage extends InferRow<typeof buildPackageUsage> {}
