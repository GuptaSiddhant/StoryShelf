import type { InferRow } from "../db/define-table.ts";
import type { projectMembers } from "../db/tables/project.ts";

/** A project-membership row. */
export interface ProjectMember extends InferRow<typeof projectMembers> {}
