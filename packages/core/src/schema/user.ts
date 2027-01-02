import type { InferRow } from "../db/define-table.ts";
import type { users } from "../db/tables/user.ts";

/** How a user authenticates. */
export type AuthProvider = "local" | "oidc" | "shared";

/** A user row. */
export interface User extends InferRow<typeof users> {}
