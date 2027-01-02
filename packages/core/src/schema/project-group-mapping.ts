import type { InferRow } from "../db/define-table.ts";
import type { projectGroupMappings } from "../db/tables/project.ts";

/** An identity-provider group to project-role mapping row. */
export interface ProjectGroupMapping extends InferRow<typeof projectGroupMappings> {}
