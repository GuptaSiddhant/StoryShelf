import type { InferRow } from "../db/define-table.ts";
import type { projects } from "../db/tables/project.ts";
/** A project row. */
export interface Project extends InferRow<typeof projects> {}

/** Storybook metadata synced from a project's published Storybook. */
export interface StorybookMeta {
  framework?: { name?: string; options?: unknown };
  addons?: string[];
  storiesGlobs?: string[];
  staticDirs?: string[];
  packagePath?: string;
  previewParameters?: Record<string, unknown>;
}
