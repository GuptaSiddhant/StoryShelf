/* oxlint-disable typescript/no-unnecessary-condition, typescript/no-unnecessary-boolean-literal-compare -- removed in the next commit (#1226) */
/**
 * Read-only server-wide view of users for the shelf-admin People tab (#1524). Never selects a
 * password hash, session or token; the caller shows emails only to shelf admins and never logs them.
 */
import { and, asc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { DatabaseAdapter } from "../adapters/database.ts";
import type { User } from "../schema/user.ts";
import { col } from "./columns.ts";

/** Which users the list keeps. */
export type UserDirectoryFilter = "all" | "disabled" | "never";

/** One row of the People table. */
export interface DirectoryUser {
  id: string;
  name: string;
  email: string;
  role: User["role"];
  disabled: boolean;
  lastLoginAt: string | null;
  /** Projects the user is a member of. */
  projectCount: number;
}

/** A page of users and how many match in all. */
export interface DirectoryPage {
  users: DirectoryUser[];
  total: number;
}

/** A pending invite: issued, not accepted, not expired. */
export interface PendingInvite {
  id: string;
  name: string;
  email: string;
  expiresAt: string;
  createdAt: string;
}

/** The cheap numbers the System overview shows. */
export interface DirectoryCounts {
  users: number;
  pendingInvites: number;
  /** Enabled users whose last sign-in is older than the window; never-signed-in users are not counted. */
  inactive: number;
}

/** Days without a sign-in after which the overview counts a user as inactive. */
export const INACTIVE_DAYS = 90;

/** Read-only queries over users, invites and memberships. */
export class UserDirectoryModel {
  readonly #db: DatabaseAdapter;

  constructor(db: DatabaseAdapter) {
    this.#db = db;
  }

  /** One page of users (newest sign-in first, never-signed-in last by name), filtered. */
  async list(input: {
    filter: UserDirectoryFilter;
    page: number;
    pageSize: number;
  }): Promise<DirectoryPage> {
    const users = this.#db.tables.users;
    const where = this.#filterWhere(input.filter);
    const rows = (await this.#db.list(users, {
      ...(where ? { where } : {}),
      // Signed-in users first, newest first; NULL placement differs per dialect, so sort it out.
      orderBy: sql`(${col(users, "lastLoginAt")} IS NULL) ASC, ${col(users, "lastLoginAt")} DESC, ${col(users, "name")} ASC`,
      limit: input.pageSize,
      offset: (input.page - 1) * input.pageSize,
    })) as unknown as User[];
    const counts = await this.#projectCounts(rows.map((row) => row.id));
    return {
      total: await this.#db.count(users, where),
      users: rows.map((row) => ({
        id: row.id,
        name: row.displayNameOverride ?? row.name,
        email: row.email,
        role: row.role,
        disabled: row.disabled === true,
        lastLoginAt: row.lastLoginAt,
        projectCount: counts.get(row.id) ?? 0,
      })),
    };
  }

  /** Invites still open at `now`, soonest to expire first, at most `limit`. */
  async pendingInvites(
    now: Date,
    limit: number,
  ): Promise<{ total: number; rows: PendingInvite[] }> {
    const tokens = this.#db.tables.userInviteTokens;
    const where = this.#openInvites(now);
    const invites = (await this.#db.list(tokens, {
      where,
      orderBy: asc(col(tokens, "expiresAt")),
      limit,
    })) as unknown as { id: string; userId: string; expiresAt: string; createdAt: string }[];
    const users = await this.#usersById(invites.map((invite) => invite.userId));
    return {
      total: await this.#db.count(tokens, where),
      rows: invites.flatMap((invite) => {
        const user = users.get(invite.userId);
        return user
          ? [
              {
                id: invite.id,
                name: user.name,
                email: user.email,
                expiresAt: invite.expiresAt,
                createdAt: invite.createdAt,
              },
            ]
          : [];
      }),
    };
  }

  /** Three counts, no row data: what the overview tile reads. */
  async counts(now: Date): Promise<DirectoryCounts> {
    const users = this.#db.tables.users;
    const cutoff = new Date(now.getTime() - INACTIVE_DAYS * 86_400_000).toISOString();
    const [total, pendingInvites, inactive] = await Promise.all([
      this.#db.count(users),
      this.#db.count(this.#db.tables.userInviteTokens, this.#openInvites(now)),
      this.#db.count(
        users,
        and(eq(col(users, "disabled"), false), lt(col(users, "lastLoginAt"), cutoff)),
      ),
    ]);
    return { users: total, pendingInvites, inactive };
  }

  #filterWhere(filter: UserDirectoryFilter): SQL | undefined {
    const users = this.#db.tables.users;
    if (filter === "disabled") return eq(col(users, "disabled"), true);
    return filter === "never" ? isNull(col(users, "lastLoginAt")) : undefined;
  }

  #openInvites(now: Date): SQL | undefined {
    const tokens = this.#db.tables.userInviteTokens;
    // ISO strings compare in time order.
    return and(isNull(col(tokens, "usedAt")), gte(col(tokens, "expiresAt"), now.toISOString()));
  }

  async #usersById(ids: string[]): Promise<Map<string, User>> {
    if (ids.length === 0) return new Map();
    const rows = (await this.#db.list(this.#db.tables.users, {
      where: inArray(col(this.#db.tables.users, "id"), ids),
    })) as unknown as User[];
    return new Map(rows.map((row) => [row.id, row]));
  }

  async #projectCounts(userIds: string[]): Promise<Map<string, number>> {
    const members = this.#db.tables.projectMembers;
    const counts = await Promise.all(
      userIds.map(async (id) => await this.#db.count(members, eq(col(members, "userId"), id))),
    );
    return new Map(userIds.map((id, index) => [id, counts[index] ?? 0]));
  }
}
