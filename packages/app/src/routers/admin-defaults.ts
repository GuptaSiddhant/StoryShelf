/** `GET`/`PUT /api/v1/admin/defaults`: the shelf defaults new projects copy (ADR 0055, decision 5). */
import { createRoute, z } from "@hono/zod-openapi";
import { ShelfDefaultsModel } from "@storyshelf/core/models";
import { isUserFacingError } from "@storyshelf/core/utils";
import { HTTPException } from "hono/http-exception";
import type { ShelfRouter } from "../app-types.ts";
import { getStore } from "../store.ts";
import { requireSiteAdmin } from "./helpers.ts";
import { badRequest, forbidden as forbiddenResponse } from "./schemas.ts";

/** The document's keys are validated by core's `ShelfDefaultsSchema` (ADR 0055, decision 2). */
const defaultsSchema = z.record(z.string(), z.unknown()).openapi("ShelfDefaults");

const getDefaultsRoute = createRoute({
  method: "get",
  tags: ["Admin"],
  summary: "Read the shelf defaults for new projects",
  path: "/api/v1/admin/defaults",
  responses: {
    200: {
      content: { "application/json": { schema: defaultsSchema } },
      description: "The stored defaults; a missing key is not set",
    },
    ...forbiddenResponse,
  },
});

const putDefaultsRoute = createRoute({
  method: "put",
  tags: ["Admin"],
  summary: "Replace the shelf defaults for new projects",
  path: "/api/v1/admin/defaults",
  request: {
    body: { content: { "application/json": { schema: z.record(z.string(), z.unknown()) } } },
  },
  responses: {
    200: {
      content: { "application/json": { schema: defaultsSchema } },
      description: "The defaults now stored",
    },
    ...badRequest,
    ...forbiddenResponse,
  },
});

/** Register the shelf-admin endpoints that read and replace the shelf defaults. */
export function registerAdminDefaults(app: ShelfRouter): void {
  app.openapi(getDefaultsRoute, async (c) => {
    requireSiteAdmin(c);
    const { db, logger } = getStore();
    return c.json(await new ShelfDefaultsModel(db, logger).get(), 200);
  });

  app.openapi(putDefaultsRoute, async (c) => {
    requireSiteAdmin(c);
    const { db, logger, user } = getStore();
    try {
      const stored = await new ShelfDefaultsModel(db, logger).set(
        c.req.valid("json"),
        user?.id ?? null,
      );
      return c.json(stored, 200);
    } catch (error) {
      if (isUserFacingError(error)) {
        throw new HTTPException(400, { message: error.message });
      }
      throw error;
    }
  });
}
