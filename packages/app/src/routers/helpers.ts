import { MemberModel } from "@storyshelf/core/models";
import { ProjectModel } from "@storyshelf/core/models";
import { TokenModel } from "@storyshelf/core/models";
import { UserModel } from "@storyshelf/core/models";
import type { Project } from "@storyshelf/core/schema";
import type { Token } from "@storyshelf/core/schema";
import type { ProjectRole } from "@storyshelf/core/types";
import { isUserFacingError, sha256, timingSafeEqualString } from "@storyshelf/core/utils";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { getStore } from "../store.ts";
/** Send a JSON response with the given status code. */
export function json(c: Context, data: unknown, status: ContentfulStatusCode = 200): Response {
  return c.json(data, status);
}

/**
 * Whether the text of `error` was written for the person who sees it: a `UserFacingError`
 * (a deliberate refusal) or an `HTTPException` (its message is the answer). Anything else is a
 * driver, storage or library failure whose text is internal.
 */
function isClientSafe(error: unknown): error is Error {
  return isUserFacingError(error) || error instanceof HTTPException;
}

/**
 * The text a handler may answer with for a caught `error`: its own message when it is
 * {@link isClientSafe}, otherwise `fallback`, with the original logged (never sent). Use this
 * wherever a `catch` turns an error into response text; never read `error.message` for a response.
 */
export function publicMessage(error: unknown, fallback: string): string {
  if (isClientSafe(error)) {
    return error.message;
  }
  getStore().logger.error({ err: error }, "unexpected error answered with a generic message");
  return fallback;
}

/** Throw a 401 Unauthorized error for unauthenticated requests. */
export function unauthorized(): never {
  throw new HTTPException(401, { message: "Unauthorized" });
}

/** Throw a 403 Forbidden error for requests lacking the required role. */
export function forbidden(message = "Forbidden"): never {
  throw new HTTPException(403, { message });
}

/** Throw a 404 Not Found error with a custom message. */
export function notFound(message = "Not found"): never {
  throw new HTTPException(404, { message });
}

/**
 * The answer for a project the caller has no role on. It is the answer for a slug that does not
 * exist (`Project not found`), so a signed-in user cannot tell which project slugs exist. `403`
 * is only for a caller who can see the project but lacks the role for the action.
 */
export function projectHidden(): never {
  notFound("Project not found");
}

/** Pass when `role` is one of `minRoles`; 404 for no role at all, 403 for too little. */
function enforceRole(role: ProjectRole | null, minRoles: readonly ProjectRole[]): void {
  if (!role) {
    projectHidden();
  }
  if (!minRoles.includes(role)) {
    forbidden();
  }
}

/** Resolve the current session user's effective role on a project. */
export async function currentProjectRole(projectId: string): Promise<ProjectRole | null> {
  const { db, user } = getStore();
  if (!user) {
    return null;
  }
  return await new MemberModel(db).effectiveRole(user.role, projectId, user.id);
}

/** Look up a project by its URL slug, returning null when absent. */
export async function findProjectBySlug(slug: string): Promise<Project | null> {
  const { db } = getStore();
  return await new ProjectModel(db).getBySlug(slug);
}

async function resolveProjectByToken(
  c: Context,
  slug: string,
): Promise<{ project: Project; token: Token } | null> {
  const authHeader = c.req.header("authorization");
  // The bootstrap admin token is not a project token: let callers grant it as admin.
  if (authHeader?.startsWith("Bearer ") && !requestHasAdminToken(c)) {
    return await bearerProject(authHeader.slice("Bearer ".length), slug);
  }
  return null;
}

/** The project and token a bearer `token` grants for `slug`: 401 when unknown, 403 for another project. */
async function bearerProject(
  token: string,
  slug: string,
): Promise<{ project: Project; token: Token }> {
  const found = await new TokenModel(getStore().db).findByHash(sha256(token));
  if (!found) {
    unauthorized();
  }
  const project = await new ProjectModel(getStore().db).get(found.projectId);
  if (!project || project.slug !== slug) {
    forbidden();
  }
  await recordTokenUse(found);
  return { project, token: found };
}

/** Record a token's use (throttled to one write an hour); a failed write never fails the request. */
async function recordTokenUse(token: Token): Promise<void> {
  try {
    await new TokenModel(getStore().db).touch(token);
  } catch (err) {
    getStore().logger.warn({ err, tokenId: token.id }, "could not record token use");
  }
}

/**
 * Resolve a bearer token to an effective project role.
 * Tokens without an owner (legacy pre-binding rows) resolve as viewer;
 * tokens whose owner no longer exists resolve to null (deny).
 */
export async function tokenProjectRole(
  token: Token,
  projectId: string,
): Promise<ProjectRole | null> {
  if (!token.userId) {
    return "viewer";
  }
  const { db } = getStore();
  const user = await new UserModel(db).get(token.userId);
  if (!user) {
    return null;
  }
  return await new MemberModel(db).effectiveRole(user.role, projectId, user.id);
}

/** Resolve a project by slug, honoring CLI bearer-token access. */
export async function resolveProject(c: Context, slug: string): Promise<Project> {
  const viaToken = await resolveProjectByToken(c, slug);
  if (viaToken) {
    return viaToken.project;
  }
  const found = await findProjectBySlug(slug);
  if (!found) {
    notFound("Project not found");
  }
  return found;
}

/**
 * True when the request bears the configured bootstrap admin token.
 * Covers site-admin routes AND project routes (as admin) so a fresh
 * instance is fully operable before any user exists. Timing-safe;
 * unset `adminToken` never matches.
 */
export function requestHasAdminToken(c: Context): boolean {
  const adminToken = getStore().config.adminToken;
  if (!adminToken) {
    return false;
  }
  const header = c.req.header("authorization");
  if (!header?.startsWith("Bearer ")) {
    return false;
  }
  return timingSafeEqualString(header.slice("Bearer ".length), adminToken);
}

/**
 * Enforce the caller's project role for a given project.
 *
 * Authorization model (ADR 0008):
 * - No auth adapter configured -> all operations permitted (development mode).
 * - Bootstrap admin token -> grants access as admin (see `requestHasAdminToken`).
 * - Bearer token (CLI) -> grants access to its own project regardless of role.
 * - Session user -> must have an effective role in `minRoles`: no role at all answers 404 (as for
 *   an unknown project), a role that is too low answers 403.
 */
export async function assertRole(
  projectId: string,
  ...minRoles: readonly ProjectRole[]
): Promise<void> {
  if (!getStore().authEnabled) {
    return;
  }
  enforceRole(await currentProjectRole(projectId), minRoles);
}

/** The last project a request was authorized for, so a second identical check costs nothing. */
const authorized = new WeakMap<Context, { key: string; project: Project }>();

/** Resolve a project by slug and enforce the caller's minimum role. */
export async function resolveAuthorizedProject(
  c: Context,
  slug: string,
  ...minRoles: readonly ProjectRole[]
): Promise<Project> {
  const key = `${slug} ${minRoles.join(",")}`;
  const known = authorized.get(c);
  if (known?.key === key) {
    return known.project;
  }
  const project = await authorizeProject(c, slug, minRoles);
  authorized.set(c, { key, project });
  return project;
}

async function authorizeProject(
  c: Context,
  slug: string,
  minRoles: readonly ProjectRole[],
): Promise<Project> {
  const viaToken = await resolveProjectByToken(c, slug);
  if (viaToken) {
    return await authorizeToken(viaToken, minRoles);
  }
  const found = await findProjectBySlug(slug);
  if (!found) {
    notFound("Project not found");
  }
  if (!requestHasAdminToken(c)) {
    await assertRole(found.id, ...minRoles);
  }
  return found;
}

/**
 * The token's project when its owner's effective role is one of `minRoles`; 403 otherwise, saying
 * which role the token has and which it needs. With no auth adapter (development mode, ADR 0008)
 * a project token may do anything, as `assertRole` permits for everyone.
 */
async function authorizeToken(
  { project, token }: { project: Project; token: Token },
  minRoles: readonly ProjectRole[],
): Promise<Project> {
  if (!getStore().authEnabled) {
    return project;
  }
  const role = await tokenProjectRole(token, project.id);
  if (!role || !minRoles.includes(role)) {
    forbidden(tokenRefusal(role, minRoles));
  }
  return project;
}

/** Why a token was refused: its role (or none, when its owner is gone) and the roles that may. */
function tokenRefusal(role: ProjectRole | null, minRoles: readonly ProjectRole[]): string {
  const needs = `needs the ${minRoles.join(" or ")} role`;
  return role
    ? `This token has the ${role} role on the project but this action ${needs}. Create a token as a project developer or admin.`
    : `This token's owner has no role on the project, so it cannot act; this action ${needs}. Create a new token.`;
}

/**
 * Who a verdict is attributed to (ADR 0013, decision 3): the session user, or the user who owns
 * the bearer token. `null` only when the instance has no auth adapter at all (one anonymous
 * reviewer). With auth on, a caller that cannot be traced to a user (the bootstrap admin token, a
 * token without an owner) is refused.
 */
export async function resolveReviewer(c: Context): Promise<string | null> {
  const { authEnabled, user } = getStore();
  if (!authEnabled) {
    return null;
  }
  if (user) {
    return user.id;
  }
  const header = c.req.header("authorization");
  if (!header?.startsWith("Bearer ")) {
    return unauthorized();
  }
  return await tokenReviewer(requestHasAdminToken(c) ? null : header.slice("Bearer ".length));
}

/**
 * Who a comment is attributed to: the session user, else the owner of the bearer token (the same
 * attribution as {@link resolveReviewer}). Unlike a verdict, a comment never needs a user: the
 * admin token, a token without an owner (or whose owner is gone) and an instance without auth keep
 * `null`.
 */
export async function resolveCommenter(c: Context): Promise<string | null> {
  const { authEnabled, user } = getStore();
  if (!authEnabled) {
    return null;
  }
  if (user) {
    return user.id;
  }
  const header = c.req.header("authorization");
  if (!header?.startsWith("Bearer ") || requestHasAdminToken(c)) {
    return null;
  }
  return await tokenOwnerId(header.slice("Bearer ".length));
}

/** The id of the existing user owning bearer `secret`; null for an unknown or ownerless token. */
async function tokenOwnerId(secret: string): Promise<string | null> {
  const { db } = getStore();
  const token = await new TokenModel(db).findByHash(sha256(secret));
  const owner = token?.userId ? await new UserModel(db).get(token.userId) : null;
  return owner?.id ?? null;
}

/** The user owning bearer `secret` (null for the admin token); 403 when no user can be traced. */
async function tokenReviewer(secret: string | null): Promise<string> {
  const { db } = getStore();
  const token = secret === null ? null : await new TokenModel(db).findByHash(sha256(secret));
  if (!token?.userId || !(await new UserModel(db).get(token.userId))) {
    throw new HTTPException(403, {
      message: "A verdict needs a user: use a token created by the reviewer or sign in",
    });
  }
  return token.userId;
}

/** Whether the caller is a site-level admin (always true when auth is disabled). */
export function isSiteAdmin(c: Context): boolean {
  if (!getStore().authEnabled) {
    return true;
  }
  return getStore().user?.role === "admin" || requestHasAdminToken(c);
}

/** Require a site-level admin (or permit when auth is disabled). */
export function requireSiteAdmin(c: Context): void {
  if (!isSiteAdmin(c)) {
    forbidden();
  }
}

/** Require the current session user to hold one of the given project roles. */
export async function requireProjectRole(
  projectId: string,
  ...minRoles: ProjectRole[]
): Promise<void> {
  await assertRole(projectId, ...minRoles);
}
