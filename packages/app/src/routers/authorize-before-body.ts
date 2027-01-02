/**
 * Route middleware for the routes that take a larger body (#1735): check the project role first.
 * `app.openapi` runs a route's `middleware` ahead of its validators, which are what read the body,
 * so a caller with no access is refused before a byte of it is asked for.
 */
import type { ProjectRole } from "@storyshelf/core/types";
import type { MiddlewareHandler } from "hono";
import { resolveAuthorizedProject } from "./helpers.ts";

/**
 * Refuse a caller without one of `minRoles` on the route's `:slug` project, with the answers
 * `resolveAuthorizedProject` gives. The handler still calls that itself; the second call is
 * answered from the request, without another look-up.
 */
export function authorizeBeforeBody(...minRoles: readonly ProjectRole[]): MiddlewareHandler {
  return async (c, next) => {
    await resolveAuthorizedProject(c, c.req.param("slug") ?? "", ...minRoles);
    await next();
  };
}
