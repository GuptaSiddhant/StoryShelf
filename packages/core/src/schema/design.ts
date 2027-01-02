import type { InferRow } from "../db/define-table.ts";
import type { designLinks, designCredentials, designNodes } from "../db/tables/integration.ts";
/** A design link: a project-level file link (`importPath` null) or a component mapping override. */
export interface DesignLink extends InferRow<typeof designLinks> {}

/** The project-wide token of a design provider (an admin pastes it; encrypted at rest). */
export interface DesignCredential extends InferRow<typeof designCredentials> {}

/** Cached design file/node metadata, keyed by project, provider, viewer, file key and node id. */
export interface DesignNode extends InferRow<typeof designNodes> {}
