import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import type { Auth } from "@storyshelf/core/auth";
import { UserDirectoryModel, type UserDirectoryFilter } from "@storyshelf/core/models";
import type { AdminPeopleView, PeopleRowView } from "./pages/admin-people.tsx";

/** Users per page of the People table. */
export const PEOPLE_PAGE_SIZE = 25;
/** Pending invites shown before the rest are left to the invite form. */
export const TOP_INVITES = 10;

/** The `filter` query of the People tab: absent is every user. */
export function peopleFilter(raw: string | undefined): UserDirectoryFilter | null {
  if (raw === undefined || raw === "") return "all";
  return raw === "disabled" || raw === "never" ? raw : null;
}

/** The largest page whose row offset is still a safe integer. */
export const MAX_PEOPLE_PAGE = Math.floor(Number.MAX_SAFE_INTEGER / PEOPLE_PAGE_SIZE);

/** What a provider id is called: the login page's label, `Password` for the credential account. */
function methodLabels(auth: Auth | undefined): Map<string, string> {
  const labels = new Map<string, string>([
    ["credential", "Password"],
    ["passkey", "Passkey"],
  ]);
  for (const method of auth?.loginMethods() ?? []) {
    if (method.kind === "oauth" || method.kind === "sso") labels.set(method.id, method.label);
  }
  return labels;
}

/** The People tab: one page of users with how they sign in, plus the invites still open. */
export async function adminPeopleView(
  db: DatabaseAdapter,
  auth: Auth | undefined,
  now: Date,
  input: { filter: UserDirectoryFilter; page: number },
): Promise<AdminPeopleView> {
  const directory = new UserDirectoryModel(db);
  const [page, invites] = await Promise.all([
    directory.list({ filter: input.filter, page: input.page, pageSize: PEOPLE_PAGE_SIZE }),
    directory.pendingInvites(now, TOP_INVITES),
  ]);
  const methods: Map<string, string[]> =
    (await auth?.signInMethods?.(page.users.map((user) => user.id))) ?? new Map<string, string[]>();
  const labels = methodLabels(auth);
  const users: PeopleRowView[] = page.users.map((user) => ({
    ...user,
    methods: (methods.get(user.id) ?? []).map((id) => labels.get(id) ?? id),
  }));
  return {
    users,
    total: page.total,
    page: input.page,
    pageSize: PEOPLE_PAGE_SIZE,
    filter: input.filter,
    invites,
  };
}

/** The `page` query: absent is page 1, else a whole number from 1 up; null when it is neither. */
export function peoplePage(raw: string | undefined): number | null {
  if (raw === undefined) return 1;
  const page = Number(raw);
  return /^\d+$/u.test(raw) && page >= 1 && page <= MAX_PEOPLE_PAGE ? page : null;
}
