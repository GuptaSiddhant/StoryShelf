/** CI tokens for project-scoped API access. */
import { and, eq, isNull, lt } from "drizzle-orm";
import type { Table } from "drizzle-orm";
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { Token } from "../schema/token.ts";
import { randomToken } from "../utils/hash.ts";
import { ulid } from "../utils/ulid.ts";
import { col } from "./columns.ts";

/** Tables required by {@link TokenModel}. */
export interface TokenTables {
  tokens: Table;
}

/** A token's last use is written at most once per this many milliseconds (one hour). */
export const TOKEN_USE_THROTTLE_MS = 3_600_000;

/** Data operations for CI tokens. */
export class TokenModel {
  private readonly tables: TokenTables;
  private readonly db: DatabaseAdapter;

  /**
   * @param db - Database adapter.
   * @param tables - Table handles.
   */
  constructor(db: DatabaseAdapter, tables?: TokenTables) {
    this.db = db;
    this.tables = tables ?? { tokens: db.tables.tokens };
  }

  /**
   * Create a token record storing its hash.
   *
   * @param projectId - Project ID.
   * @param input - Token name, hash, and optional owning user ID (null for
   * legacy/admin-token minting; such tokens resolve as viewer).
   * @returns The created token.
   */
  async create(
    projectId: string,
    input: { name: string; hash: string; userId?: string | null },
  ): Promise<Token> {
    return (await this.db.insert(this.tables.tokens, {
      id: ulid(),
      projectId,
      name: input.name,
      hash: input.hash,
      userId: input.userId ?? null,
      createdAt: new Date().toISOString(),
    })) as unknown as Token;
  }

  /**
   * Mint a new `shelf_` token for a project and store only its hash.
   *
   * @returns The stored record and the plaintext value (shown to the user once).
   */
  async issue(
    projectId: string,
    input: { name: string; userId?: string | null },
  ): Promise<{ token: Token; value: string }> {
    const { value, hash } = randomToken("shelf_");
    const token = await this.create(projectId, { name: input.name, hash, userId: input.userId });
    return { token, value };
  }

  /** List all tokens for a project. */
  async list(projectId: string): Promise<Token[]> {
    return (await this.db.list(this.tables.tokens, {
      where: eq(col(this.tables.tokens, "projectId"), projectId),
    })) as unknown as Token[];
  }

  /** Fetch a token by id within a project, or null if not found. */
  async get(projectId: string, id: string): Promise<Token | null> {
    const rows = (await this.db.list(this.tables.tokens, {
      where: and(
        eq(col(this.tables.tokens, "projectId"), projectId),
        eq(col(this.tables.tokens, "id"), id),
      ),
      limit: 1,
    })) as unknown as Token[];
    return rows[0] ?? null;
  }

  /** Fetch a token by its hashed value, or null if not found. */
  async findByHash(hash: string): Promise<Token | null> {
    const rows = (await this.db.list(this.tables.tokens, {
      where: eq(col(this.tables.tokens, "hash"), hash),
      limit: 1,
    })) as unknown as Token[];
    return rows[0] ?? null;
  }

  /**
   * Record that a token authenticated a request. At most one write per token per hour: the
   * condition is part of the update, so concurrent requests cannot both write.
   *
   * @returns Whether this call wrote.
   */
  async touch(token: Pick<Token, "id" | "lastUsedAt">, now: Date = new Date()): Promise<boolean> {
    const cutoff = new Date(now.getTime() - TOKEN_USE_THROTTLE_MS).toISOString();
    if (token.lastUsedAt && token.lastUsedAt >= cutoff) {
      return false;
    }
    const lastUsed = col(this.tables.tokens, "lastUsedAt");
    const stamp = now.toISOString();
    const row = (await this.db.updateWhere(
      this.tables.tokens,
      token.id,
      { lastUsedAt: stamp },
      token.lastUsedAt ? lt(lastUsed, cutoff) : isNull(lastUsed),
    )) as unknown as Token | null;
    // `updateWhere` answers the current row when the condition no longer held.
    return row?.lastUsedAt === stamp;
  }

  /**
   * Delete one of a project's tokens. A token of another project is left alone.
   *
   * @returns Whether the project had the token.
   */
  async remove(projectId: string, id: string): Promise<boolean> {
    const found = await this.get(projectId, id);
    if (!found) {
      return false;
    }
    await this.db.remove(this.tables.tokens, found.id);
    return true;
  }
}
