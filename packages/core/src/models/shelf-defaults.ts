/** Shelf-wide defaults for new projects (ADR 0055): one validated JSON document, copied on create. */
import { z } from "zod";
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { Logger } from "../logger.ts";
import { SHELF_DEFAULTS_ID, type ShelfDefaultsRow } from "../schema/shelf-defaults.ts";
import { UserFacingError } from "../utils/user-facing-error.ts";
import {
  browsersSchema,
  modesAllowlistSchema,
  playTimeoutMsSchema,
  reviewApprovalsSchema,
  storybookUrlTtlSchema,
  viewportsSchema,
} from "./project-fields.ts";

/**
 * The settings a new project copies from the shelf (ADR 0055, decision 3). Each field reuses the
 * schema the project settings use, and an absent key means "not set": the database default applies.
 * Identity, access, channels, `aiProfile` and `switchStories` are never copied.
 */
export const ShelfDefaultsSchema = z.object({
  pixelThreshold: z.number().optional(),
  maxDiffRatio: z.number().optional(),
  browsers: browsersSchema.optional(),
  viewports: viewportsSchema.optional(),
  modesAllowlist: modesAllowlistSchema.optional(),
  runA11y: z.boolean().optional(),
  runTests: z.boolean().optional(),
  executePlay: z.boolean().optional(),
  playTimeoutMs: playTimeoutMsSchema.optional(),
  detectUnstable: z.boolean().optional(),
  cancelSuperseded: z.boolean().optional(),
  reviewEnabled: z.boolean().optional(),
  reviewApprovals: reviewApprovalsSchema.optional(),
  requireVerifiedDefault: z.boolean().optional(),
  storybookUrlTtlSeconds: storybookUrlTtlSchema.optional(),
});

/** Validated shelf defaults; a missing key is "not set". */
export type ShelfDefaults = z.infer<typeof ShelfDefaultsSchema>;

/** Tables required by {@link ShelfDefaultsModel}. */
export interface ShelfDefaultsTables {
  shelfDefaults: DatabaseAdapter["tables"]["shelfDefaults"];
}

/** Reads and writes the one `shelf_defaults` row. */
export class ShelfDefaultsModel {
  readonly #db: DatabaseAdapter;
  readonly #table: ShelfDefaultsTables["shelfDefaults"];
  readonly #logger: Logger | undefined;

  constructor(db: DatabaseAdapter, logger?: Logger, tables?: ShelfDefaultsTables) {
    this.#db = db;
    this.#table = (tables ?? { shelfDefaults: db.tables.shelfDefaults }).shelfDefaults;
    this.#logger = logger;
  }

  /**
   * The stored defaults, validated key by key. An unknown key is ignored with a warning; a key that
   * fails validation is dropped with a log line, never applied. `{}` when nothing is stored.
   */
  async get(): Promise<ShelfDefaults> {
    const row = (await this.#db.get(this.#table, SHELF_DEFAULTS_ID)) as ShelfDefaultsRow | null;
    if (row === null) {
      return {};
    }
    return this.#validKeys(this.#parseDocument(row.settings));
  }

  #validKeys(stored: Record<string, unknown>): ShelfDefaults {
    const fields = ShelfDefaultsSchema.shape as Record<string, z.ZodType | undefined>;
    const valid: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(stored)) {
      const parsed = fields[key]?.safeParse(value);
      if (parsed === undefined) {
        this.#logger?.warn({ key }, "Ignoring an unknown shelf default");
      } else if (parsed.success) {
        valid[key] = parsed.data;
      } else {
        this.#logger?.warn(
          { key, issue: parsed.error.issues[0]?.message },
          "Dropping an invalid shelf default",
        );
      }
    }
    return valid;
  }

  /** Replace the defaults. An unknown key or an invalid value is refused, naming the key. */
  async set(settings: unknown, userId: string | null): Promise<ShelfDefaults> {
    const parsed = ShelfDefaultsSchema.strict().safeParse(settings);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const path = issue?.path.join(".") ?? "";
      throw new UserFacingError(
        `Invalid shelf default${path === "" ? "" : ` "${path}"`}: ${issue?.message ?? "refused"}`,
      );
    }
    const fields = {
      settings: JSON.stringify(parsed.data),
      updatedAt: new Date().toISOString(),
      updatedBy: userId,
    };
    await this.#write(fields);
    return parsed.data;
  }

  async #write(fields: Omit<ShelfDefaultsRow, "id">): Promise<void> {
    if ((await this.#db.get(this.#table, SHELF_DEFAULTS_ID)) !== null) {
      await this.#db.update(this.#table, SHELF_DEFAULTS_ID, fields);
      return;
    }
    try {
      await this.#db.insert(this.#table, { id: SHELF_DEFAULTS_ID, ...fields });
    } catch (error) {
      // Another instance wrote the row first: this write still wins, as a later one.
      if ((await this.#db.get(this.#table, SHELF_DEFAULTS_ID)) === null) {
        throw error;
      }
      await this.#db.update(this.#table, SHELF_DEFAULTS_ID, fields);
    }
  }

  #parseDocument(text: string): Record<string, unknown> {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Falls through to the log line below.
    }
    this.#logger?.warn("Ignoring unreadable shelf defaults");
    return {};
  }
}
