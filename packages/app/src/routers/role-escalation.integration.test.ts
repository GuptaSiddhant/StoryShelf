import {
  BuildModel,
  CommentModel,
  LabelModel,
  MemberModel,
  ProjectGroupMappingModel,
  ProjectModel,
  SnapshotModel,
  TokenModel,
  WebhookModel,
} from "@storyshelf/core/models";
import { makeStorage } from "@storyshelf/core/test-helpers";
/**
 * Role escalation (threat model 1.4): every project-scoped and site-admin route, called by each
 * project role, through the real app on SQLite. `MIN_ROLE` records the lowest role each route
 * admits; a role below it is refused (403) and the role itself is not. The table is a ratchet: a
 * new route under `/projects/:slug` or `/admin` fails until its minimum role is listed here.
 */
import { PROJECT_ROLES, type ProjectRole } from "@storyshelf/core/types";
import { sha256 } from "@storyshelf/core/utils";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { getCsrfToken } from "../middleware/csrf.ts";
import { API_ROUTE_CLASSES } from "../routes/api-routes.ts";
import { PAGE_ROUTE_CLASSES } from "../routes/page-routes.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { stubRunner } from "../test-runner.ts";

const SECRET = "role-escalation-secret-role-escalation";
const PORTAL = "https://shelf.example";
const NOW = "2026-01-01T00:00:00.000Z";

/** Who may call a route: the lowest project role, or only a site admin. */
type MinRole = ProjectRole | "site-admin";

/** The callers, lowest first: one member per project role, then the site admin. */
const CALLERS = [
  { id: "viewer", role: "viewer" },
  { id: "developer", role: "developer" },
  { id: "approver", role: "approver" },
  { id: "admin", role: "admin" },
  { id: "root", role: "site-admin" },
] as const satisfies readonly { id: string; role: MinRole }[];

/** Rank of a role: higher may do more. */
const RANK: Readonly<Record<MinRole, number>> = {
  viewer: 0,
  developer: 1,
  approver: 2,
  admin: 3,
  "site-admin": 4,
};

/** The lowest role each route admits. */
const MIN_ROLE: Readonly<Record<string, MinRole>> = {
  "GET /api/v1/projects/:slug": "viewer",
  "PATCH /api/v1/projects/:slug": "admin",
  "DELETE /api/v1/projects/:slug": "site-admin",
  "GET /api/v1/projects/:slug/builds": "viewer",
  "POST /api/v1/projects/:slug/builds": "developer",
  "POST /api/v1/projects/:slug/builds/:buildId/usage": "developer",
  "PUT /api/v1/projects/:slug/builds/:buildId/zip": "developer",
  "POST /api/v1/projects/:slug/builds/:buildId/dedup": "developer",
  "POST /api/v1/projects/:slug/builds/:buildId/content": "developer",
  "POST /api/v1/projects/:slug/builds/:buildId/manifest": "developer",
  "GET /api/v1/projects/:slug/builds/:buildId": "viewer",
  "DELETE /api/v1/projects/:slug/builds/:buildId": "approver",
  "GET /api/v1/projects/:slug/label-types": "viewer",
  "POST /api/v1/projects/:slug/label-types": "admin",
  "DELETE /api/v1/projects/:slug/label-types/:key": "admin",
  "PATCH /api/v1/projects/:slug/label-types/:key": "admin",
  "GET /api/v1/projects/:slug/links": "viewer",
  "PUT /api/v1/projects/:slug/links": "admin",
  "GET /api/v1/projects/:slug/design/renders/:renderId": "viewer",
  "GET /api/v1/projects/:slug/members": "viewer",
  "POST /api/v1/projects/:slug/members": "admin",
  "PATCH /api/v1/projects/:slug/members/:userId": "admin",
  "DELETE /api/v1/projects/:slug/members/:userId": "admin",
  "GET /api/v1/projects/:slug/group-mappings": "viewer",
  "POST /api/v1/projects/:slug/group-mappings": "admin",
  "DELETE /api/v1/projects/:slug/group-mappings/:mappingId": "admin",
  "GET /api/v1/projects/:slug/tokens": "admin",
  "POST /api/v1/projects/:slug/tokens": "admin",
  "DELETE /api/v1/projects/:slug/tokens/:tokenId": "admin",
  "GET /api/v1/projects/:slug/webhooks": "admin",
  "POST /api/v1/projects/:slug/webhooks": "admin",
  "DELETE /api/v1/projects/:slug/webhooks/:webhookId": "admin",
  "GET /api/v1/projects/:slug/notification-channels": "admin",
  "POST /api/v1/projects/:slug/notification-channels": "admin",
  "POST /api/v1/projects/:slug/notification-channels/:channelId/retry": "admin",
  "DELETE /api/v1/projects/:slug/notification-channels/:channelId": "admin",
  "GET /api/v1/projects/:slug/notifications/me": "viewer",
  "PUT /api/v1/projects/:slug/notifications/me": "viewer",
  "DELETE /api/v1/projects/:slug/notifications/me": "viewer",
  "GET /api/v1/projects/:slug/notifications": "admin",
  "GET /api/v1/admin/notification-channels": "site-admin",
  "POST /api/v1/admin/notification-channels": "site-admin",
  "DELETE /api/v1/admin/notification-channels/:channelId": "site-admin",
  "GET /api/v1/admin/defaults": "site-admin",
  "PUT /api/v1/admin/defaults": "site-admin",
  "POST /api/v1/admin/credentials/reencrypt": "site-admin",
  "POST /api/v1/admin/check-storage": "site-admin",
  "POST /api/v1/admin/purge": "site-admin",
  "POST /api/v1/admin/invites": "site-admin",
  "GET /api/v1/projects/:slug/builds/in-flight": "developer",
  "GET /api/v1/projects/:slug/builds/skip-source": "developer",
  "POST /api/v1/projects/:slug/builds/skipped": "developer",
  "POST /api/v1/projects/:slug/builds/cancel": "developer",
  "POST /api/v1/projects/:slug/builds/:buildId/affected": "developer",
  "POST /api/v1/projects/:slug/builds/:buildId/retry": "developer",
  "POST /api/v1/projects/:slug/builds/:buildId/cancel": "developer",
  "GET /api/v1/projects/:slug/builds/:buildId/snapshots": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/story-status": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/preview-token": "viewer",
  "POST /api/v1/projects/:slug/builds/:buildId/snapshots/:snapshotId/approve": "approver",
  "POST /api/v1/projects/:slug/builds/:buildId/snapshots/:snapshotId/reject": "approver",
  "POST /api/v1/projects/:slug/builds/:buildId/approve-all": "approver",
  "POST /api/v1/projects/:slug/builds/:buildId/reject-all": "approver",
  "POST /api/v1/projects/:slug/builds/:buildId/stories/:storyId/modes/:modeKey/approve": "approver",
  "POST /api/v1/projects/:slug/builds/:buildId/stories/:storyId/modes/:modeKey/reject": "approver",
  "POST /api/v1/projects/:slug/builds/:buildId/rediff": "approver",
  "GET /api/v1/projects/:slug/builds/:buildId/attempts": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/attempts/:attemptNo": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/attempts/:attemptNo/logs": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/snapshots/:snapshotId/usage": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/snapshots/:snapshotId/image": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/snapshots/:snapshotId/diff": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/snapshots/:snapshotId/baseline": "viewer",
  "GET /api/v1/projects/:slug/baselines/export": "viewer",
  "POST /api/v1/projects/:slug/baselines/import": "approver",
  "GET /api/v1/projects/:slug/builds/:buildId/insights/latest": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/insights": "viewer",
  "POST /api/v1/projects/:slug/builds/:buildId/insights": "viewer",
  "GET /api/v1/projects/:slug/insights/health": "viewer",
  "POST /api/v1/projects/:slug/insights/health": "viewer",
  "GET /api/v1/projects/:slug/builds/:buildId/comments": "viewer",
  "POST /api/v1/projects/:slug/builds/:buildId/comments": "developer",
  "POST /api/v1/projects/:slug/builds/:buildId/comments/:commentId/resolve": "developer",
  "POST /api/v1/projects/:slug/builds/:buildId/comments/:commentId/reopen": "developer",
  "GET /api/v1/projects/:slug/builds/:buildId/reviews": "viewer",
  "POST /api/v1/projects/:slug/builds/:buildId/reviews": "approver",
  "GET /api/v1/projects/:slug/builds/:buildId/changeset": "viewer",
  "GET /projects/:slug/labels": "viewer",
  "GET /projects/:slug/labels/:key/*": "viewer",
  "GET /projects/:slug/settings": "viewer",
  "GET /projects/:slug/settings/:tab": "viewer",
  "GET /projects/:slug/settings/general/edit": "admin",
  "GET /projects/:slug/settings/review/edit": "admin",
  "POST /projects/:slug/settings": "admin",
  "POST /projects/:slug/settings/review": "admin",
  "POST /projects/:slug/delete": "site-admin",
  "POST /projects/:slug/settings/labels": "admin",
  "POST /projects/:slug/settings/labels/:key": "admin",
  "POST /projects/:slug/settings/labels/:key/delete": "admin",
  "POST /projects/:slug/settings/links": "admin",
  "POST /projects/:slug/settings/links/delete": "admin",
  "GET /projects/:slug/design/coverage": "viewer",
  "GET /projects/:slug/settings/design/files/new": "admin",
  "GET /projects/:slug/settings/design/components/new": "admin",
  "GET /projects/:slug/settings/design/:provider/token/edit": "admin",
  "POST /projects/:slug/settings/design/files": "admin",
  "POST /projects/:slug/settings/design/files/:id/delete": "admin",
  "POST /projects/:slug/settings/design/components": "admin",
  "POST /projects/:slug/settings/design/components/:id/delete": "admin",
  "POST /projects/:slug/settings/design/:provider/token": "admin",
  "POST /projects/:slug/settings/design/:provider/token/delete": "admin",
  "POST /projects/:slug/get-started/token": "admin",
  "GET /projects/:slug/get-started/status": "viewer",
  "GET /projects/:slug/settings/tokens/new": "admin",
  "POST /projects/:slug/settings/tokens": "admin",
  "POST /projects/:slug/settings/tokens/:tokenId/delete": "admin",
  "GET /projects/:slug/settings/webhooks/new": "admin",
  "POST /projects/:slug/settings/webhooks": "admin",
  "POST /projects/:slug/settings/webhooks/:webhookId/delete": "admin",
  "GET /projects/:slug/settings/notifications/new": "admin",
  "GET /projects/:slug/settings/notifications/:channelId/edit": "admin",
  "GET /projects/:slug/settings/git/new": "admin",
  "GET /projects/:slug/settings/git/:linkId/edit": "admin",
  "POST /projects/:slug/settings/git": "admin",
  "POST /projects/:slug/settings/git/:linkId": "admin",
  "POST /projects/:slug/settings/git/:linkId/delete": "admin",
  "POST /projects/:slug/settings/notifications": "admin",
  "POST /projects/:slug/settings/notifications/:channelId/edit": "admin",
  "POST /projects/:slug/settings/notifications/:channelId/delete": "admin",
  "POST /projects/:slug/settings/notifications/:channelId/retry": "admin",
  "POST /projects/:slug/settings/notifications/me": "viewer",
  "GET /projects/:slug/settings/members/new": "admin",
  "GET /projects/:slug/settings/members/groups/new": "admin",
  "POST /projects/:slug/settings/members": "admin",
  "POST /projects/:slug/settings/members/:userId/remove": "admin",
  "POST /projects/:slug/settings/members/owners": "admin",
  "POST /projects/:slug/settings/members/groups": "admin",
  "POST /projects/:slug/settings/members/groups/:mappingId/remove": "admin",
  "GET /admin": "site-admin",
  "GET /admin/server": "site-admin",
  "GET /admin/capture": "site-admin",
  "GET /admin/jobs": "site-admin",
  "GET /admin/storage": "site-admin",
  "GET /admin/deliveries": "site-admin",
  "GET /admin/people": "site-admin",
  "GET /admin/defaults": "site-admin",
  "POST /admin/defaults": "site-admin",
  "POST /admin/credentials/reencrypt": "site-admin",
  "GET /admin/public-origin/edit": "site-admin",
  "GET /admin/invites/new": "site-admin",
  "POST /admin/invites": "site-admin",
  "POST /admin/public-origin": "site-admin",
  "POST /admin/public-origin/report": "site-admin",
  "POST /admin/public-origin/clear": "site-admin",
  "GET /admin/git": "site-admin",
  "POST /admin/git/settings": "site-admin",
  "POST /admin/git/connections/:id/remove": "site-admin",
  "GET /admin/git/connections/new": "site-admin",
  "POST /admin/git/connections": "site-admin",
  "GET /admin/git/github/return": "site-admin",
  "POST /admin/git/github/confirm": "site-admin",
  "GET /admin/git/links/:id/approve": "site-admin",
  "POST /admin/git/links/:id/approve": "site-admin",
  "GET /admin/git/links/:id/refuse": "site-admin",
  "POST /admin/git/links/:id/refuse": "site-admin",
  "GET /admin/git/channels/:id/move": "site-admin",
  "POST /admin/git/channels/:id/move": "site-admin",
  "GET /admin/ai": "site-admin",
  "GET /projects/:slug/storybook": "viewer",
  "GET /projects/:slug/storybook/": "viewer",
  "GET /projects/:slug/storybook/build/:buildId": "viewer",
  "GET /projects/:slug/storybook/:key/*": "viewer",
  "GET /projects/:slug/storybook/build/:buildId/*": "viewer",
  "GET /projects/:slug/jobs": "viewer",
  "POST /projects/:slug/settings/tests": "admin",
  "GET /projects/:slug/settings/capture/extras": "admin",
  "POST /projects/:slug/settings/capture": "admin",
  "POST /projects/:slug/settings/capture/superseded": "admin",
  "POST /projects/:slug/settings/capture/environment": "admin",
  "POST /projects/:slug/settings/thresholds": "admin",
  "POST /projects/:slug/settings/ai": "site-admin",
  "GET /projects/:slug/insights/health/panel": "viewer",
  "POST /projects/:slug/insights/health/generate": "viewer",
  "GET /projects/:slug/builds/:buildId/insights/panel": "viewer",
  "POST /projects/:slug/builds/:buildId/insights/generate": "viewer",
  "GET /projects/:slug/builds/:buildId/attempts": "viewer",
  "GET /projects/:slug/builds/:buildId/attempts/:attemptNo": "viewer",
  "GET /projects/:slug/builds/:buildId/attempts/:attemptNo/log.txt": "viewer",
  "POST /projects/:slug/builds/:buildId/comments": "developer",
  "POST /projects/:slug/builds/:buildId/mention-suggest": "developer",
  "POST /projects/:slug/builds/:buildId/mention-complete": "developer",
  "POST /projects/:slug/builds/:buildId/comments/:commentId/resolve": "developer",
  "POST /projects/:slug/builds/:buildId/comments/:commentId/reopen": "developer",
  "POST /projects/:slug/builds/:buildId/reviews": "approver",
  "GET /projects/:slug": "viewer",
  "GET /projects/:slug/builds": "viewer",
  "POST /projects/:slug/builds/cancel": "developer",
  "GET /projects/:slug/builds/:buildId": "viewer",
  "GET /projects/:slug/builds/:buildId/diff": "viewer",
  "GET /projects/:slug/library": "viewer",
  "GET /projects/:slug/components/*": "viewer",
};

/** Routes the table covers: every route that names a project, and every site-admin route. */
function guardedRoutes(): string[] {
  return Object.keys({ ...API_ROUTE_CLASSES, ...PAGE_ROUTE_CLASSES }).filter((key) =>
    /^[A-Z]+ (?:\/api\/v1)?\/(?:projects\/:slug|admin)(?:\/|$)/u.test(key),
  );
}

/** Bodies for the JSON routes that validate their input before they authorize the caller. */
const BODIES: Readonly<Record<string, unknown>> = {
  "POST /api/v1/projects/:slug/builds": { gitSha: "c".repeat(40), gitBranch: "feature/x" },
  "POST /api/v1/projects/:slug/builds/:buildId/usage": { usage: [] },
  "POST /api/v1/projects/:slug/builds/:buildId/dedup": { hashes: [] },
  "POST /api/v1/projects/:slug/builds/:buildId/manifest": { files: [] },
  "POST /api/v1/projects/:slug/label-types": { key: "linear", name: "Linear" },
  "PUT /api/v1/projects/:slug/links": { links: [] },
  // Self-promotion: the caller asks for the admin role.
  "POST /api/v1/projects/:slug/members": { userId: "viewer", role: "admin" },
  "PATCH /api/v1/projects/:slug/members/:userId": { role: "admin" },
  "POST /api/v1/projects/:slug/group-mappings": { groupName: "everyone", role: "admin" },
  "POST /api/v1/projects/:slug/tokens": { name: "escalated" },
  "POST /api/v1/projects/:slug/webhooks": { url: "https://hooks.example/new" },
  "POST /api/v1/projects/:slug/notification-channels": {
    provider: "webhook",
    config: { url: "https://hooks.example/channel" },
  },
  "POST /api/v1/admin/notification-channels": {
    provider: "webhook",
    config: { url: "https://hooks.example/channel" },
  },
  "POST /api/v1/admin/invites": { email: "new@example.com", role: "admin" },
  "POST /api/v1/projects/:slug/builds/skipped": {
    gitSha: "d".repeat(40),
    gitBranch: "feature/y",
    sourceBuildId: ":buildId",
    changedFiles: [],
    entryIds: [],
    idempotencyKey: "skip-1",
  },
  "POST /api/v1/projects/:slug/builds/:buildId/affected": {
    baselineSha: "a".repeat(40),
    changedFiles: [],
    affectedImportPaths: [],
  },
  "POST /api/v1/projects/:slug/builds/:buildId/reviews": { verdict: "approved" },
  "POST /api/v1/projects/:slug/builds/:buildId/comments": { body: "hello" },
};

/** Query strings for reads that require one. */
const QUERIES: Readonly<Record<string, string>> = {
  "GET /api/v1/projects/:slug/builds/in-flight": "?branch=main",
  "GET /api/v1/projects/:slug/builds/skip-source": `?branch=main&sha=${"a".repeat(40)}`,
};

/** Routes that remove the project or the build the other routes need: they run last. */
const DESTRUCTIVE = new Set([
  "DELETE /api/v1/projects/:slug",
  "POST /projects/:slug/delete",
  "DELETE /api/v1/projects/:slug/builds/:buildId",
]);

const USERS = CALLERS.map(({ id }) => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role: id === "root" ? ("admin" as const) : ("member" as const),
}));

const auth = stubAuth(null, {
  check: async (request: Request) => {
    const cookie = request.headers.get("cookie") ?? "";
    const id = /storyshelf_session=(?<id>\w+)/u.exec(cookie)?.groups?.["id"];
    return await Promise.resolve(USERS.find((user) => user.id === id) ?? null);
  },
});

type Db = ReturnType<typeof createSqliteDatabase>;

/** A project with one of everything a route can name, and a member per project role. */
async function seed(db: Db): Promise<{ slug: string; ids: Record<string, string> }> {
  await Promise.all(
    USERS.map(async (user) => {
      await db.insert(db.tables.users, {
        ...user,
        avatarUrl: null,
        lastLoginAt: null,
        createdAt: NOW,
      });
    }),
  );
  const project = await new ProjectModel(db).create({ name: "Alpha", gitRepository: "acme/alpha" });
  const members = new MemberModel(db);
  for (const role of PROJECT_ROLES) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- four rows, in order
    await members.set(project.id, role, role);
  }
  const build = await new BuildModel(db).create(project.id, {
    gitSha: "a".repeat(40),
    gitBranch: "main",
    isDefault: true,
  });
  const snapshot = await new SnapshotModel(db).create(project.id, build.id, {
    storyId: "button--primary",
    storyName: "Primary",
    storyTitle: "Button",
    viewportName: "desktop",
    viewportWidth: 1280,
    viewportHeight: 720,
    screenshotPath: "missing.png",
  });
  const comment = await new CommentModel(db).create(project.id, build.id, "admin", {
    body: "first",
  });
  const token = await new TokenModel(db).create(project.id, {
    name: "ci",
    hash: sha256("alpha-ci-token"),
    userId: "admin",
  });
  const webhook = await new WebhookModel(db, undefined, SECRET).create(project.id, {
    url: "https://hooks.example/alpha",
    secret: "whsec",
  });
  await new LabelModel(db).createType(project.id, { key: "jira", name: "Jira" });
  const mapping = await new ProjectGroupMappingModel(db).create(project.id, "staff", "viewer");
  return {
    slug: project.slug,
    ids: {
      buildId: build.id,
      snapshotId: snapshot.id,
      storyId: "button--primary",
      modeKey: "default",
      commentId: comment.id,
      attemptNo: "1",
      renderId: "render-1",
      key: "jira",
      mappingId: mapping.id,
      // The viewer is the member other members act on, never the caller of a write that passes.
      userId: "viewer",
      tokenId: token.id,
      webhookId: webhook.id,
      channelId: "channel-1",
      id: build.id,
      provider: "figma",
      linkId: "link-1",
      tab: "access",
    },
  };
}

/** A request path for a route key: every parameter from `ids`, every wildcard a file. */
function pathOf(key: string, slug: string, ids: Record<string, string>): string {
  const pattern = key.split(" ")[1] ?? "";
  const filled = pattern
    .replace(":slug", slug)
    .replaceAll(/:(?<name>[a-zA-Z]+)/gu, (_match, name: string) => ids[name] ?? "x")
    .replaceAll("*", "index.html");
  return `${filled}${QUERIES[key] ?? ""}`;
}

/** The body of a write: JSON with the seeded ids for the API, an empty form for pages. */
function bodyOf(key: string, ids: Record<string, string>): string | FormData {
  if (key === "POST /api/v1/projects/:slug/builds/:buildId/content") {
    return new FormData();
  }
  if (!key.includes(" /api/")) {
    return "";
  }
  return JSON.stringify(BODIES[key] ?? {}).replaceAll(
    /":(?<name>[a-zA-Z]+)"/gu,
    (match, name: string) => (ids[name] === undefined ? match : `"${ids[name]}"`),
  );
}

let requests = 0;

/** Call `key` as `caller` from the portal, with a valid CSRF token: only the role can refuse it. */
async function call(
  app: ReturnType<typeof createShelfApp>,
  key: string,
  caller: string,
  where: { slug: string; ids: Record<string, string> },
): Promise<number> {
  requests += 1;
  const method = key.split(" ")[0] ?? "GET";
  const json = key.includes(" /api/");
  const write = method !== "GET";
  const body = bodyOf(key, where.ids);
  const response = await app.request(`${PORTAL}${pathOf(key, where.slug, where.ids)}`, {
    method,
    headers: {
      cookie: `storyshelf_session=${caller}`,
      origin: PORTAL,
      "x-csrf-token": getCsrfToken(SECRET, caller),
      // A fresh client address per request keeps the rate limiter from answering for the route.
      "x-forwarded-for": `10.3.${Math.floor(requests / 250) % 250}.${requests % 250}`,
      ...(write && typeof body === "string"
        ? { "content-type": json ? "application/json" : "application/x-www-form-urlencoded" }
        : {}),
    },
    ...(write ? { body } : {}),
  });
  await response.body?.cancel();
  return response.status;
}

/**
 * Every row that belongs to the project, by table: what a refused write must leave as it was. A
 * member's own notification settings are theirs to write, whatever their role.
 */
async function projectRows(db: Db, projectId: string, caller: string): Promise<string> {
  const rows = await Promise.all(
    Object.entries(db.tables).map(async ([name, table]) => {
      const all = (await db.list(table, {}).catch(() => [])) as Record<string, unknown>[];
      const own = all.filter(
        (row) =>
          (row["projectId"] === projectId || row["id"] === projectId) &&
          !(name === "notificationSubscriptions" && row["userId"] === caller),
      );
      return [name, own] as const;
    }),
  );
  return JSON.stringify(rows);
}

/** Boot a fresh app and project, run every route as `caller`, and report each status. */
async function statusesFor(
  caller: string,
): Promise<{ statuses: Map<string, number>; unchanged: boolean }> {
  const scratchDir = await mkdtemp(join(tmpdir(), "storyshelf-roles-"));
  const db = createSqliteDatabase(":memory:");
  await db.lifecycle?.setup({ config: {}, logger: pino({ level: "silent" }) });
  const where = await seed(db);
  const app = createShelfApp({
    database: db,
    storage: makeStorage().storage,
    auth,
    testing: { runner: stubRunner() },
    // Every route registers and answers: skipped builds would otherwise be a 404 for everyone.
    skippedBuilds: true,
    config: { secret: SECRET, scratchDir, publicBaseUrl: PORTAL },
    logger: pino({ level: "silent" }),
  });
  await app.lifecycle.setup();
  const projectId = (await new ProjectModel(db).getBySlug(where.slug))?.id ?? "";
  const before = await projectRows(db, projectId, caller);
  const statuses = new Map<string, number>();
  const ordered = guardedRoutes().toSorted(
    (a, b) => Number(DESTRUCTIVE.has(a)) - Number(DESTRUCTIVE.has(b)),
  );
  try {
    for (const key of ordered) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- in order: the destructive routes go last
      statuses.set(key, await call(app, key, caller, where));
    }
    return { statuses, unchanged: before === (await projectRows(db, projectId, caller)) };
  } finally {
    await app.lifecycle.teardown();
    await rm(scratchDir, { recursive: true, force: true });
  }
}

describe("role escalation (threat model 1.4)", () => {
  it("lists the minimum role of every project-scoped and site-admin route", () => {
    const routes = guardedRoutes();
    expect(routes.length).toBeGreaterThan(150);
    expect(
      routes.filter((key) => !(key in MIN_ROLE)),
      "add the route's lowest admitted role to MIN_ROLE",
    ).toEqual([]);
    expect(
      Object.keys(MIN_ROLE).filter((key) => !routes.includes(key)),
      "MIN_ROLE lists a route that no longer exists",
    ).toEqual([]);
  });

  it.each(CALLERS)(
    "refuses $role every route above its role, and admits it to the rest",
    { timeout: 60_000 },
    async ({ id, role }) => {
      const { statuses } = await statusesFor(id);
      const wrong = [...statuses].flatMap(([key, status]) => {
        const refused = RANK[role] < RANK[MIN_ROLE[key] ?? "site-admin"];
        return refused === (status === 403) ? [] : [`${key} -> ${String(status)}`];
      });
      expect(wrong).toEqual([]);
    },
  );

  it(
    "leaves the project unchanged after every write a viewer may not make",
    { timeout: 60_000 },
    async () => {
      expect((await statusesFor("viewer")).unchanged).toBe(true);
    },
  );
});
