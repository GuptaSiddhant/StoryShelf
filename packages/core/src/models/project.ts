/** Project records and slug management. */
import { eq, like } from "drizzle-orm";
import type { Table } from "drizzle-orm";
import type { DatabaseAdapter } from "../adapters/database.ts";
import { isReservedLabel, isUlidShape } from "../content-hosts.ts";
import type { Project } from "../schema/project.ts";
import { slugify, ulid } from "../utils/ulid.ts";
import { col } from "./columns.ts";
import {
  settingsForCreate,
  type ProjectCreateOptions,
  type ProjectSettingsInput,
} from "./project-create-values.ts";

/** Tables required by {@link ProjectModel}. */
export interface ProjectTables {
  projects: Table;
}

/** Data operations for project records. */
export class ProjectModel {
  private readonly tables: ProjectTables;
  private readonly db: DatabaseAdapter;

  /**
   * @param db - Database adapter.
   * @param tables - Table handles (injected by the database adapter).
   */
  constructor(db: DatabaseAdapter, tables?: ProjectTables) {
    this.db = db;
    this.tables = tables ?? { projects: db.tables.projects };
  }

  /**
   * Create a project with a unique slug.
   *
   * @param input - Project creation input.
   * @param options - The shelf defaults to copy (ADR 0055): explicit input, then the default, then
   *   the database default.
   * @returns The created project.
   */
  async create(input: ProjectCreateInput, options: ProjectCreateOptions = {}): Promise<Project> {
    const now = new Date().toISOString();
    const slug = await this.uniqueSlug(input.name);
    return (await this.db.insert(this.tables.projects, {
      id: ulid(),
      name: input.name,
      slug,
      gitRepository: input.gitRepository,
      gitDefaultBranch: input.gitDefaultBranch ?? "main",
      storybookMeta: input.storybookMeta ? JSON.stringify(input.storybookMeta) : null,
      ...(input.switchStories === undefined ? {} : { switchStories: input.switchStories }),
      ...(await settingsForCreate(input, options)),
      createdAt: now,
      updatedAt: now,
    })) as unknown as Project;
  }

  /** Fetch a project by id, or null if not found. */
  async get(id: string): Promise<Project | null> {
    return (await this.db.get(this.tables.projects, id)) as unknown as Project | null;
  }

  /** Fetch a project by its slug, or null if not found. */
  async getBySlug(slug: string): Promise<Project | null> {
    const rows = (await this.db.list(this.tables.projects, {
      where: eq(col(this.tables.projects, "slug"), slug),
      limit: 1,
    })) as unknown as Project[];
    return rows[0] ?? null;
  }

  /** List all projects. */
  async list(): Promise<Project[]> {
    return (await this.db.list(this.tables.projects)) as unknown as Project[];
  }

  /** Update mutable fields of a project. */
  async update(
    id: string,
    patch: Partial<Omit<Project, "storybookMeta">> & {
      storybookMeta?: unknown;
    },
  ): Promise<Project> {
    const normalized: Partial<Project> & Record<string, unknown> = {
      ...patch,
    } as unknown as Partial<Project> & Record<string, unknown>;
    if (
      patch.storybookMeta !== undefined &&
      patch.storybookMeta !== null &&
      typeof patch.storybookMeta !== "string"
    ) {
      normalized.storybookMeta = JSON.stringify(patch.storybookMeta);
    }
    return (await this.db.update(this.tables.projects, id, {
      ...normalized,
      updatedAt: new Date().toISOString(),
    })) as unknown as Project;
  }

  /** Delete a project by id. */
  async remove(id: string): Promise<void> {
    await this.db.remove(this.tables.projects, id);
  }

  private async uniqueSlug(name: string): Promise<string> {
    const base = slugify(name) || "project";
    if (isReservedLabel(base) || isUlidShape(base)) {
      // A reserved label or a build-id shape would collide with a host (ADR 0051, decision 5).
      return await this.uniqueSlugFrom(`${base}-project`);
    }
    return await this.uniqueSlugFrom(base);
  }

  private async uniqueSlugFrom(base: string): Promise<string> {
    // Read the base and its numbered successors (a slug is `[a-z0-9-]`, so `base%` is a plain
    // prefix); looking only at the base would hand out `base-2` again once it exists.
    const existing = (await this.db.list(this.tables.projects, {
      where: like(col(this.tables.projects, "slug"), `${base}%`),
    })) as unknown as Project[];
    const taken = new Set(existing.map((p) => p.slug));
    if (!taken.has(base)) {
      return base;
    }
    let suffix = 2;
    while (taken.has(`${base}-${suffix}`)) {
      suffix += 1;
    }
    return `${base}-${suffix}`;
  }
}

/** Input for creating a project. */
export interface ProjectCreateInput extends ProjectSettingsInput {
  name: string;
  gitRepository?: string;
  gitDefaultBranch?: string;
  storybookMeta?: unknown;
  /** Switch stories inside one loaded page (column default false when omitted; ADR 0052). */
  switchStories?: boolean;
}
