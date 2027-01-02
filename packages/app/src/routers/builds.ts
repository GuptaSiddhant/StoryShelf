import { contentHostSuffix } from "@storyshelf/core/config";
import { BuildModel, PackageUsageModel } from "@storyshelf/core/models";
import { createUrlBuilder } from "@storyshelf/core/urls";
import type { ShelfRouter } from "../app-types.ts";
import { getStore } from "../store.ts";
import { registerAttempts } from "./attempts.ts";
import { registerBuildCancel } from "./build-cancel.ts";
import { registerBuildChangeset } from "./build-changeset.ts";
import { registerBuildReviews } from "./build-reviews.ts";
import { registerBuildSkip } from "./build-skip.ts";
import { buildWaitState } from "./build-wait-state.ts";
import { registerBuildsCancelBulk } from "./builds-cancel-bulk.ts";
import { registerBuildsCancelForm } from "./builds-cancel-form.ts";
import { registerBuildsInFlight } from "./builds-in-flight.ts";
import {
  manifestOf,
  missingHashes,
  publishManifest,
  storeContentUpload,
  storeZipUpload,
} from "./builds-upload.handlers.ts";
import {
  VIEW_ROLES,
  DEVELOPER_ROLES,
  APPROVER_ROLES,
  assertNotSkipped,
  buildForProject,
  createBuildRecord,
} from "./builds.handlers.ts";
import {
  affectedRoute,
  contentUploadRoute,
  createBuildRoute,
  dedupRoute,
  deleteBuildRoute,
  getBuildRoute,
  listBuildsRoute,
  manifestRoute,
  retryBuildRoute,
  uploadZipRoute,
  usageRoute,
} from "./builds.routes.ts";
import { registerComments } from "./comments.ts";
import { CONTENT_ENCODINGS } from "./content-encoding.ts";
import { flashHx } from "./flash.ts";
import { resolveAuthorizedProject } from "./helpers.ts";
import { hxRefresh } from "./htmx.ts";
import { registerOffline } from "./offline.ts";
import { registerSnapshots } from "./snapshots.ts";
import { registerStoryStatus } from "./story-status.ts";

/** Register the build list, upload, fetch, retry, and delete endpoints. */
export function registerBuilds(app: ShelfRouter): void {
  // Before `GET …/builds/:buildId`, which would otherwise take `in-flight` or `skip-source` for a build id.
  registerBuildsInFlight(app);
  registerBuildsCancelBulk(app);
  registerBuildsCancelForm(app);
  registerBuildSkip(app);
  registerBuildCollection(app);
  registerBuildReports(app);
  registerBuildUploads(app);
  registerBuildItem(app);
  registerBuildSiblings(app);
}

/** `GET` and `POST …/builds`: list a project's builds and create one. */
function registerBuildCollection(app: ShelfRouter): void {
  app.openapi(listBuildsRoute, async (c) => {
    const project = await resolveAuthorizedProject(c, c.req.valid("param").slug, ...VIEW_ROLES);
    const { status, branch, labelKey, labelValue } = c.req.valid("query");
    const builds = new BuildModel(getStore().db).list(project.id, {
      status,
      branch: branch ?? undefined,
      labelKey: labelKey ?? undefined,
      labelValue: labelValue ?? undefined,
    });
    return c.json(await builds);
  });

  app.openapi(createBuildRoute, async (c) => {
    const slug = c.req.valid("param").slug;
    const project = await resolveAuthorizedProject(c, slug, ...DEVELOPER_ROLES);
    const build = await createBuildRecord(project, c.req.valid("json"));
    const urls = createUrlBuilder("/", contentHostSuffix(getStore().config));
    return c.json(
      {
        build,
        uploadUrl: `/api/v1/projects/${project.slug}/builds/${build.id}/zip`,
        buildUrl: urls.build(project.slug, build.id),
        baselineSha: build.baselineSha,
        testing: getStore().testing,
      },
      202,
    );
  });
}

/** `POST …/builds/:buildId/affected` and `…/usage`: what the CLI reports about a build. */
function registerBuildReports(app: ShelfRouter): void {
  app.openapi(affectedRoute, async (c) => {
    const { slug, buildId } = c.req.valid("param");
    const project = await resolveAuthorizedProject(c, slug, ...DEVELOPER_ROLES);
    const build = await buildForProject(project.id, buildId);
    const { baselineSha, changedFiles, affectedImportPaths } = c.req.valid("json");
    const updated = await new BuildModel(getStore().db).setAffected(build.id, {
      baselineSha,
      changedFiles,
      affectedImportPaths,
    });
    return c.json(updated);
  });

  app.openapi(usageRoute, async (c) => {
    const { slug, buildId } = c.req.valid("param");
    const project = await resolveAuthorizedProject(c, slug, ...DEVELOPER_ROLES);
    const build = await buildForProject(project.id, buildId);
    const { usage } = c.req.valid("json");
    const stored = await new PackageUsageModel(getStore().db).replaceForBuild(
      project.id,
      build.id,
      usage,
    );
    return c.json({ stored });
  });
}

/** The zip upload and the file-by-file upload (dedup, content, manifest). */
function registerBuildUploads(app: ShelfRouter): void {
  app.openapi(uploadZipRoute, async (c) => {
    const { slug, buildId } = c.req.valid("param");
    const project = await resolveAuthorizedProject(c, slug, ...DEVELOPER_ROLES);
    const build = await buildForProject(project.id, buildId);
    const published = await storeZipUpload(project.id, build, c.req.raw.body, c.get("requestId"));
    return c.json(published, 202);
  });

  app.openapi(dedupRoute, async (c) => {
    const { slug, buildId } = c.req.valid("param");
    const project = await resolveAuthorizedProject(c, slug, ...DEVELOPER_ROLES);
    await buildForProject(project.id, buildId);
    const needed = await missingHashes(c.req.valid("json").hashes);
    return c.json({ needed, encodings: [...CONTENT_ENCODINGS] });
  });

  app.openapi(contentUploadRoute, async (c) => {
    const { slug, buildId } = c.req.valid("param");
    const project = await resolveAuthorizedProject(c, slug, ...DEVELOPER_ROLES);
    await buildForProject(project.id, buildId);
    await storeContentUpload(project.id, buildId, c.req);
    return c.json({ ok: true }, 200);
  });

  app.openapi(manifestRoute, async (c) => {
    const { slug, buildId } = c.req.valid("param");
    const project = await resolveAuthorizedProject(c, slug, ...DEVELOPER_ROLES);
    const build = await buildForProject(project.id, buildId);
    const { files } = c.req.valid("json");
    const manifest = manifestOf(files);
    const published = await publishManifest(project.id, build.id, files, manifest);
    if (published) await getStore().enqueueCapture?.(build.id, c.get("requestId"));
    return c.json({ ok: true }, 200);
  });
}

/** `GET`, retry and `DELETE` of one build. */
function registerBuildItem(app: ShelfRouter): void {
  app.openapi(getBuildRoute, async (c) => {
    const { slug, buildId } = c.req.valid("param");
    const project = await resolveAuthorizedProject(c, slug, ...VIEW_ROLES);
    const build = await buildForProject(project.id, buildId);
    return c.json({ ...build, ...(await buildWaitState(build)) });
  });

  app.openapi(retryBuildRoute, async (c) => {
    const { slug, buildId } = c.req.valid("param");
    const project = await resolveAuthorizedProject(c, slug, ...DEVELOPER_ROLES);
    const build = await buildForProject(project.id, buildId);
    assertNotSkipped(build, "retried");
    const updated = await new BuildModel(getStore().db).resetStatus(build.id, "pending");
    await getStore().enqueueCapture?.(build.id, c.get("requestId"));
    hxRefresh(c);
    flashHx(c, "Capture queued");
    return c.json(updated, 202);
  });

  app.openapi(deleteBuildRoute, async (c) => {
    const { slug, buildId } = c.req.valid("param");
    const project = await resolveAuthorizedProject(c, slug, ...APPROVER_ROLES);
    const build = await buildForProject(project.id, buildId);
    await new BuildModel(getStore().db).remove(build.id);
    return c.body(null, 204);
  });
}

/** The routes that hang off a build: snapshots, comments, reviews, attempts and the rest. */
function registerBuildSiblings(app: ShelfRouter): void {
  registerSnapshots(app);
  registerStoryStatus(app);
  registerOffline(app);
  registerComments(app);
  registerBuildReviews(app);
  registerBuildChangeset(app);
  registerBuildCancel(app);
  registerAttempts(app);
}
