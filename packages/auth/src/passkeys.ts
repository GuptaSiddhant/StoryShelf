/**
 * Shelf-side passkey inventory plus the local-credential flag.
 *
 * The profile page needs both to decide which security sections to render:
 * the key list (with the "register a 2nd key" nudge) and the password form
 * (only when a `credential` account exists — social-only users have none).
 * Registration and deletion go through the passkey plugin endpoints;
 * deletion is ownership-scoped server-side.
 */
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import { eq, inArray } from "@storyshelf/core/orm";
import { baseAuthTables } from "./auth-tables.ts";
import { tableColumn } from "./invites.ts";

/** One registered passkey for the profile page. */
export interface EnginePasskeyInfo {
  id: string;
  name: string | null;
  deviceType: string;
  backedUp: boolean;
  transports: string | null;
  aaguid: string | null;
  createdAt: string;
}

/** Registered passkeys for a user, oldest first. */
export async function listUserPasskeys(
  db: DatabaseAdapter,
  userId: string,
): Promise<EnginePasskeyInfo[]> {
  const rows = (await db.list(baseAuthTables.passkey, {
    where: eq(tableColumn(baseAuthTables.passkey, "userId"), userId),
  })) as Record<string, unknown>[];
  return rows
    .map((row) => ({
      id: String(row["id"]),
      name: (row["name"] as string | null) ?? null,
      deviceType: typeof row["deviceType"] === "string" ? row["deviceType"] : "unknown",
      backedUp: row["backedUp"] === true,
      transports: (row["transports"] as string | null) ?? null,
      aaguid: (row["aaguid"] as string | null) ?? null,
      createdAt: String(row["createdAt"]),
    }))
    .toSorted((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}

/** Whether the user can change a local password (has a credential account). */
export async function hasPasswordCredential(db: DatabaseAdapter, userId: string): Promise<boolean> {
  const rows = (await db.list(baseAuthTables.account, {
    where: eq(tableColumn(baseAuthTables.account, "userId"), userId),
  })) as Record<string, unknown>[];
  return rows.some((row) => row["providerId"] === "credential");
}

/**
 * How each of these users can sign in, read-only: the engine's account provider ids (`credential`
 * for a password, else the social, OAuth or SSO provider id) plus `passkey` when a passkey is
 * registered. A user with none is absent from the map. Never reads a password, token or key.
 */
export async function signInMethodsOf(
  db: DatabaseAdapter,
  userIds: readonly string[],
): Promise<Map<string, string[]>> {
  const methods = new Map<string, string[]>();
  if (userIds.length === 0) return methods;
  const add = (userId: unknown, method: unknown): void => {
    const list = methods.get(String(userId)) ?? [];
    if (!list.includes(String(method))) list.push(String(method));
    methods.set(String(userId), list);
  };
  const ids = [...userIds];
  const accounts = (await db.list(baseAuthTables.account, {
    where: inArray(tableColumn(baseAuthTables.account, "userId"), ids),
  })) as Record<string, unknown>[];
  for (const row of accounts) add(row["userId"], row["providerId"]);
  const passkeys = (await db.list(baseAuthTables.passkey, {
    where: inArray(tableColumn(baseAuthTables.passkey, "userId"), ids),
  })) as Record<string, unknown>[];
  for (const row of passkeys) add(row["userId"], "passkey");
  return methods;
}
