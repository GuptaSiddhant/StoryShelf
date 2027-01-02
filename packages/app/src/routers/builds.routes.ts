/** OpenAPI route definitions of the build endpoints (`builds.ts` registers their handlers). */
import { createRoute, z } from "@hono/zod-openapi";
import { CONTENT_HASH_PATTERN } from "@storyshelf/core/utils";
import { authorizeBeforeBody } from "./authorize-before-body.ts";
import { buildCreateJsonSchema, buildListQuery, DEVELOPER_ROLES } from "./builds.handlers.ts";
import {
  badRequest,
  buildSchema,
  errorSchema,
  forbidden as forbiddenResponse,
  notFound as notFoundResponse,
  unauthorized,
} from "./schemas.ts";

export const listBuildsRoute = createRoute({
  method: "get",
  tags: ["Builds"],
  summary: "List builds",
  path: "/api/v1/projects/{slug}/builds",
  request: { params: z.object({ slug: z.string() }), query: buildListQuery },
  responses: {
    200: {
      content: { "application/json": { schema: buildSchema.array() } },
      description: "List builds for a project",
    },
    ...notFoundResponse,
    ...unauthorized,
  },
});

const buildCreatedSchema = z
  .object({
    build: buildSchema,
    uploadUrl: z.string(),
    buildUrl: z.string().openapi({
      description:
        "Path of the build page, from the server's URL builder. Never absolute: a client joins it to the server URL it already uses.",
    }),
    baselineSha: z.string().nullable(),
    testing: z.boolean().openapi({
      description:
        "False when the server has no `testing` option: the build is published but never captured or compared.",
    }),
  })
  .openapi("BuildCreated");

export const createBuildRoute = createRoute({
  method: "post",
  tags: ["Builds"],
  summary: "Create a build",
  path: "/api/v1/projects/{slug}/builds",
  request: {
    params: z.object({ slug: z.string() }),
    body: {
      content: {
        "application/json": { schema: buildCreateJsonSchema },
      },
    },
  },
  responses: {
    202: {
      content: {
        "application/json": {
          schema: buildCreatedSchema,
        },
      },
      description:
        "Build created. PUT the Storybook zip to uploadUrl to publish it (and queue capture when testing is on).",
    },
    ...badRequest,
    ...forbiddenResponse,
    ...notFoundResponse,
  },
});

export const uploadZipRoute = createRoute({
  middleware: authorizeBeforeBody(...DEVELOPER_ROLES),
  method: "put",
  tags: ["Builds"],
  summary: "Upload the Storybook zip",
  path: "/api/v1/projects/{slug}/builds/{buildId}/zip",
  request: {
    params: z.object({ slug: z.string(), buildId: z.string() }),
    body: {
      content: {
        "application/zip": {
          schema: z.string().openapi({ type: "string", format: "binary" }),
        },
      },
    },
  },
  responses: {
    202: {
      content: { "application/json": { schema: buildSchema } },
      description:
        "Zip stored. A zip up to maxInlineUnzipSize (default 50 MB) is extracted inline in this request; a larger one is published by a background job. With testing off, the build becomes approved when publishing finishes on the project's default branch (failed if it cannot be published) and stays pending on other branches; with testing on, capture sets the status.",
    },
    422: {
      content: { "application/json": { schema: errorSchema } },
      description:
        "The inline zip is invalid, unsafe, or exceeds the extraction limits. The build ends `failed`; upload again to create a new build.",
    },
    409: {
      content: { "application/json": { schema: errorSchema } },
      description: "The build already failed (for example a rejected zip); create a new build",
    },
    413: {
      content: { "application/json": { schema: errorSchema } },
      description:
        "Upload exceeds the configured size limit, or the zip is over the inline limit and this host (serverless) runs no publish consumer: upload file by file instead (POST /dedup, PUT /content, POST /manifest)",
    },
    ...badRequest,
    ...forbiddenResponse,
    ...notFoundResponse,
  },
});

const contentHashSchema = z.string().regex(CONTENT_HASH_PATTERN, "Invalid content hash");
const dedupHashesSchema = z.object({ hashes: z.array(contentHashSchema) });
const dedupNeededSchema = z.object({
  needed: z.array(z.string()),
  encodings: z.array(z.string()).optional().openapi({
    description:
      "Encodings a file may be sent in to /content (currently `gzip`). Absent on servers that predate the field: send files as they are.",
  }),
});
export const dedupRoute = createRoute({
  middleware: authorizeBeforeBody(...DEVELOPER_ROLES),
  method: "post",
  tags: ["Builds"],
  summary: "Check which files need uploading",
  description:
    "File-by-file upload, step 1 (dedup, content, manifest): needs no zip extraction and works on any host, serverless included. Send the content hashes; the response lists those the server does not hold yet.",
  path: "/api/v1/projects/{slug}/builds/{buildId}/dedup",
  request: {
    params: z.object({ slug: z.string(), buildId: z.string() }),
    body: { content: { "application/json": { schema: dedupHashesSchema } } },
  },
  responses: {
    200: {
      content: { "application/json": { schema: dedupNeededSchema } },
      description: "Hashes needed for upload",
    },
    ...notFoundResponse,
  },
});

export const contentUploadRoute = createRoute({
  middleware: authorizeBeforeBody(...DEVELOPER_ROLES),
  method: "post",
  tags: ["Builds"],
  summary: "Upload build content",
  description:
    "File-by-file upload, step 2: store the missing files content-addressed (multipart, or one file with an X-Content-Hash header). In a multipart body each field is named by the SHA-256 of its file. When /dedup lists `gzip`, a file may instead be sent gzip-compressed in a field named `gzip:<hash>`, the hash still that of the original bytes; the compressed files of one request may expand to 64 MiB in all.",
  path: "/api/v1/projects/{slug}/builds/{buildId}/content",
  request: {
    params: z.object({ slug: z.string(), buildId: z.string() }),
    body: { content: { "multipart/form-data": { schema: z.any() } } },
  },
  responses: {
    200: {
      content: { "application/json": { schema: z.object({ ok: z.boolean() }) } },
      description: "Content uploaded",
    },
    400: {
      content: { "application/json": { schema: errorSchema } },
      description:
        "A field is not named by a content hash, or its bytes (expanded, for a compressed field) do not match it; nothing is stored",
    },
    413: {
      content: { "application/json": { schema: errorSchema } },
      description:
        "The request body, or its compressed fields once expanded, pass the limit; nothing is stored",
    },
    ...notFoundResponse,
  },
});

const manifestFileSchema = z.object({ rel: z.string(), hash: contentHashSchema, size: z.number() });
export const manifestRoute = createRoute({
  middleware: authorizeBeforeBody(...DEVELOPER_ROLES),
  method: "post",
  tags: ["Builds"],
  summary: "Store the build manifest",
  description:
    "File-by-file upload, step 3: store the path-to-hash manifest. This completes publishing. With testing off the build becomes approved when it is on the project's default branch and stays pending on other branches; with testing on, a capture is queued and sets the status.",
  path: "/api/v1/projects/{slug}/builds/{buildId}/manifest",
  request: {
    params: z.object({ slug: z.string(), buildId: z.string() }),
    body: {
      content: {
        "application/json": {
          schema: z.object({ files: z.array(manifestFileSchema) }),
        },
      },
    },
  },
  responses: {
    200: {
      content: { "application/json": { schema: z.object({ ok: z.boolean() }) } },
      description: "Manifest stored, or the same manifest was already accepted (no-op)",
    },
    409: {
      content: { "application/json": { schema: errorSchema } },
      description: "The build already accepted a different manifest",
    },
    ...notFoundResponse,
  },
});

const affectedPayloadSchema = z.object({
  baselineSha: z.string().nullable(),
  changedFiles: z.array(z.string()).max(20_000),
  affectedImportPaths: z.array(z.string()).max(20_000).nullable(),
});
export const affectedRoute = createRoute({
  middleware: authorizeBeforeBody(...DEVELOPER_ROLES),
  method: "post",
  tags: ["Builds"],
  summary: "Record the affected stories",
  path: "/api/v1/projects/{slug}/builds/{buildId}/affected",
  request: {
    params: z.object({ slug: z.string(), buildId: z.string() }),
    body: { content: { "application/json": { schema: affectedPayloadSchema } } },
  },
  responses: {
    200: {
      content: { "application/json": { schema: buildSchema } },
      description: "Affected set recorded",
    },
    ...badRequest,
    ...forbiddenResponse,
    ...notFoundResponse,
  },
});

const usageEntrySchema = z.object({
  storyImportPath: z.string().min(1).max(1024),
  packageName: z.string().min(1).max(214),
  modulePath: z.string().min(1).max(2048),
  version: z.string().max(128).nullable().optional(),
});
const usagePayloadSchema = z.object({ usage: usageEntrySchema.array().max(20_000) });
export const usageRoute = createRoute({
  middleware: authorizeBeforeBody(...DEVELOPER_ROLES),
  method: "post",
  tags: ["Builds"],
  summary: "Record the dependency packages each story uses",
  path: "/api/v1/projects/{slug}/builds/{buildId}/usage",
  request: {
    params: z.object({ slug: z.string(), buildId: z.string() }),
    body: { content: { "application/json": { schema: usagePayloadSchema } } },
  },
  responses: {
    200: {
      content: { "application/json": { schema: z.object({ stored: z.number() }) } },
      description: "Usage recorded (replaces any earlier report for the build)",
    },
    ...badRequest,
    ...forbiddenResponse,
    ...notFoundResponse,
  },
});

export const getBuildRoute = createRoute({
  method: "get",
  tags: ["Builds"],
  summary: "Get a build",
  path: "/api/v1/projects/{slug}/builds/{buildId}",
  request: { params: z.object({ slug: z.string(), buildId: z.string() }) },
  responses: {
    200: { content: { "application/json": { schema: buildSchema } }, description: "Fetch a build" },
    ...notFoundResponse,
    ...unauthorized,
  },
});

export const retryBuildRoute = createRoute({
  method: "post",
  tags: ["Builds"],
  summary: "Retry capture",
  path: "/api/v1/projects/{slug}/builds/{buildId}/retry",
  request: { params: z.object({ slug: z.string(), buildId: z.string() }) },
  responses: {
    202: {
      content: { "application/json": { schema: buildSchema } },
      description: "Build reset to pending and capture re-queued (new attempt)",
    },
    ...notFoundResponse,
  },
});

export const deleteBuildRoute = createRoute({
  method: "delete",
  tags: ["Builds"],
  summary: "Delete a build",
  path: "/api/v1/projects/{slug}/builds/{buildId}",
  request: { params: z.object({ slug: z.string(), buildId: z.string() }) },
  responses: {
    204: { description: "Build deleted" },
    ...notFoundResponse,
  },
});
