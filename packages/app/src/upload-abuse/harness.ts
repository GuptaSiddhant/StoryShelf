/**
 * Test-only harness for the abuse cases on uploaded content (#1653) and the token routes (#1654): a
 * real `createShelfApp` with the test adapters, one project created through the API (more on
 * request), and an upload that creates a build and PUTs a zip to it, as the CLI does.
 */
import type { ShelfConfig } from "@storyshelf/core/config";
import type { Logger } from "@storyshelf/core/logger";
import { BuildModel } from "@storyshelf/core/models";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import type { AuthUser } from "@storyshelf/core/types";
import { pino } from "pino";
import { createShelfApp } from "../index.tsx";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { stubRunner } from "../test-runner.ts";

/** What {@link bootUploads} builds. */
export interface BootOptions {
  scratchDir: string;
  config?: Partial<ShelfConfig>;
  /** Sign-in on, as this user (`hostSessionCookie` too, for `subdomain` mode). */
  user?: AuthUser;
  /** Turn `testing` on with the stub runner (the `/_s/` route exists only then). */
  testing?: boolean;
  /** Origin every request goes to: the portal's, in `subdomain` mode. */
  origin?: string;
  /** The app's logger; silent by default. */
  logger?: Logger;
  /** Requests a minute per client IP on the token routes (`/_s/`, `/_r/`, `/_x/`). */
  storybookUrlRateLimit?: number;
}

export type ShelfApp = ReturnType<typeof createShelfApp>;

/** One uploaded build: the upload's answer and the build it went to. */
export interface Upload {
  response: Response;
  buildId: string;
}

/** A project, as the API answers its creation. */
export interface ProjectRef {
  id: string;
  slug: string;
}

/** A booted app with one project and the calls the tests make on it. */
export interface Shelf {
  app: ShelfApp;
  db: ReturnType<typeof makeDatabase>["db"];
  /** The storage's objects by key. */
  objects: Map<string, Buffer>;
  project: ProjectRef;
  /** A request to the app, on the configured origin. */
  send: (path: string, init?: RequestInit) => Promise<Response>;
  /** Create another project through the API. */
  addProject: (name: string) => Promise<ProjectRef>;
  /** Create a build on `branch` of `project` (the first one by default) and PUT `zip` to it. */
  upload: (zip: Buffer, branch?: string, project?: ProjectRef) => Promise<Upload>;
  statusOf: (buildId: string) => Promise<string | undefined>;
}

/** A booted app with one project; `app.lifecycle.teardown` must run before the scratch directory goes. */
export async function bootUploads(options: BootOptions): Promise<Shelf> {
  const { app, db, objects } = createApp(options);
  const origin = options.origin ?? "http://localhost";
  await app.lifecycle.setup();
  const send = async (path: string, init: RequestInit = {}): Promise<Response> =>
    await app.request(`${origin}${path}`, init);
  const addProject = async (name: string): Promise<ProjectRef> =>
    (await (await send("/api/v1/projects", json({ name }))).json()) as ProjectRef;
  const project = await addProject("Abuse");
  const upload = async (zip: Buffer, branch = "main", into = project): Promise<Upload> =>
    await uploadTo(send, into, zip, branch);
  const statusOf = async (buildId: string): Promise<string | undefined> =>
    (await new BuildModel(db).get(buildId))?.status;
  return { app, db, objects, project, send, addProject, upload, statusOf };
}

/** The app over fresh test adapters, not yet set up. */
function createApp(options: BootOptions): {
  app: ShelfApp;
  db: Shelf["db"];
  objects: Map<string, Buffer>;
} {
  const { db } = makeDatabase();
  const { storage, objects } = makeStorage();
  const app = createShelfApp({
    database: db,
    storage,
    logger: options.logger ?? pino({ level: "silent" }),
    ...(options.user
      ? { auth: stubAuth(options.user, { hostSessionCookie: options.origin !== undefined }) }
      : {}),
    ...(options.testing === true ? { testing: { runner: stubRunner() } } : {}),
    ...(options.storybookUrlRateLimit === undefined
      ? {}
      : { storybookUrlRateLimit: options.storybookUrlRateLimit }),
    config: { scratchDir: options.scratchDir, ...options.config },
  });
  return { app, db, objects };
}

/** Create a build on `branch` of `project` and PUT `zip` to it, as the CLI does. */
async function uploadTo(
  send: Shelf["send"],
  project: ProjectRef,
  zip: Buffer,
  branch: string,
): Promise<Upload> {
  const created = await send(
    `/api/v1/projects/${project.slug}/builds`,
    json({ gitSha: "abc123def456", gitBranch: branch }),
  );
  const { build } = (await created.json()) as { build: { id: string } };
  const response = await send(`/api/v1/projects/${project.slug}/builds/${build.id}/zip`, {
    method: "PUT",
    headers: { "content-type": "application/zip" },
    body: new Uint8Array(zip),
  });
  return { response, buildId: build.id };
}

/** A JSON `POST`. */
export function json(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}
