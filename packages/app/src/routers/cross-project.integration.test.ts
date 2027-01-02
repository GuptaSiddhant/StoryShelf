/**
 * Project isolation (threat model 1.3): every route that takes an id besides the project slug is
 * called on project A with the ids of project B's objects, through the real app on SQLite. B's rows
 * stay as they were and no answer carries B's data. The routes come from the route table, so a new
 * route is checked as soon as it is classified.
 */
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

const SECRET = "cross-project-secret-cross-project-secret";
const PORTAL = "https://shelf.example";
const NOW = "2026-01-01T00:00:00.000Z";
const USERS = ["member", "owner"].map((id) => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role: "member" as const,
}));

const auth = stubAuth(null, {
  check: async (request: Request) => {
    const cookie = request.headers.get("cookie") ?? "";
    const id = /storyshelf_session=(?<id>\w+)/u.exec(cookie)?.groups?.["id"];
    return await Promise.resolve(USERS.find((user) => user.id === id) ?? null);
  },
});

type Db = ReturnType<typeof createSqliteDatabase>;

/** Strings only project B's data contains: none may appear in an answer to A's admin. */
const B_MARKERS = [
  "Bravo",
  "bravo-secret-comment",
  "bravo-ci",
  "hooks.example/bravo",
  "bravo-staff",
];

/** Project A (the member is its admin) and project B with one of everything; B's ids. */
async function seed(
  db: Db,
): Promise<{ slug: string; projectB: string; ids: Record<string, string> }> {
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
  const projects = new ProjectModel(db);
  const alpha = await projects.create({ name: "Alpha", gitRepository: "acme/alpha" });
  const bravo = await projects.create({ name: "Bravo", gitRepository: "acme/bravo" });
  const members = new MemberModel(db);
  await members.set(alpha.id, "member", "admin");
  await members.set(bravo.id, "owner", "admin");
  const build = await new BuildModel(db).create(bravo.id, {
    gitSha: "b".repeat(40),
    gitBranch: "main",
    isDefault: true,
  });
  const snapshot = await new SnapshotModel(db).create(bravo.id, build.id, {
    storyId: "button--primary",
    storyName: "Primary",
    storyTitle: "Button",
    viewportName: "desktop",
    viewportWidth: 1280,
    viewportHeight: 720,
    screenshotPath: "missing.png",
  });
  const comment = await new CommentModel(db).create(bravo.id, build.id, "owner", {
    body: "bravo-secret-comment",
  });
  const token = await new TokenModel(db).issue(bravo.id, { name: "bravo-ci", userId: "owner" });
  const webhook = await new WebhookModel(db, undefined, SECRET).create(bravo.id, {
    url: "https://hooks.example/bravo",
    secret: "whsec",
  });
  await new LabelModel(db).createType(bravo.id, { key: "jira", name: "Jira" });
  const mapping = await new ProjectGroupMappingModel(db).create(bravo.id, "bravo-staff", "viewer");
  return {
    slug: alpha.slug,
    projectB: bravo.id,
    ids: {
      buildId: build.id,
      snapshotId: snapshot.id,
      storyId: "button--primary",
      modeKey: "default",
      commentId: comment.id,
      attemptNo: "1",
      key: "jira",
      mappingId: mapping.id,
      userId: "owner",
      tokenId: token.token.id,
      webhookId: webhook.id,
      id: build.id,
    },
  };
}

/** Routes on A's slug that also name another object. */
function objectRoutes(): string[] {
  return Object.keys({ ...API_ROUTE_CLASSES, ...PAGE_ROUTE_CLASSES }).filter((key) =>
    /\/projects\/:slug\/.*:(?!slug)[a-zA-Z]+/u.test(key),
  );
}

/** Every row of project B, by table. */
async function rowsOf(db: Db, projectId: string): Promise<string> {
  const rows = await Promise.all(
    Object.entries(db.tables).map(async ([name, table]) => {
      const all = (await db.list(table, {}).catch(() => [])) as Record<string, unknown>[];
      return [name, all.filter((row) => row["projectId"] === projectId || row["id"] === projectId)];
    }),
  );
  return JSON.stringify(rows);
}

describe("project isolation on routes that name an object (threat model 1.3)", () => {
  it(
    "changes nothing of project B and shows none of it, on every route that names an object",
    { timeout: 60_000 },
    async () => {
      const scratchDir = await mkdtemp(join(tmpdir(), "storyshelf-idor-"));
      const db = createSqliteDatabase(":memory:");
      await db.lifecycle?.setup({ config: {}, logger: pino({ level: "silent" }) });
      const { slug, projectB, ids } = await seed(db);
      const app = createShelfApp({
        database: db,
        storage: makeStorage().storage,
        auth,
        testing: { runner: stubRunner() },
        skippedBuilds: true,
        config: { secret: SECRET, scratchDir, publicBaseUrl: PORTAL },
        logger: pino({ level: "silent" }),
      });
      await app.lifecycle.setup();
      try {
        const before = await rowsOf(db, projectB);
        const routes = objectRoutes();
        expect(routes.length).toBeGreaterThan(70);
        const leaks: string[] = [];
        let requests = 0;
        for (const key of routes) {
          const [method = "GET", pattern = ""] = key.split(" ");
          const path = pattern
            .replace(":slug", slug)
            .replaceAll(/:(?<name>[a-zA-Z]+)/gu, (_match, name: string) => ids[name] ?? "x")
            .replaceAll("*", "index.html");
          const json = pattern.startsWith("/api/");
          const write = method !== "GET";
          requests += 1;
          // oxlint-disable-next-line eslint/no-await-in-loop -- one route at a time keeps failures readable
          const response = await app.request(`${PORTAL}${path}`, {
            method,
            headers: {
              cookie: "storyshelf_session=member",
              origin: PORTAL,
              "x-csrf-token": getCsrfToken(SECRET, "member"),
              "x-forwarded-for": `10.6.${Math.floor(requests / 250)}.${requests % 250}`,
              ...(write
                ? {
                    "content-type": json ? "application/json" : "application/x-www-form-urlencoded",
                  }
                : {}),
            },
            ...(write
              ? {
                  body: json
                    ? JSON.stringify({ body: "x", verdict: "approved", role: "admin" })
                    : "",
                }
              : {}),
          });
          // oxlint-disable-next-line eslint/no-await-in-loop -- same
          const text = await response.text();
          const shown = B_MARKERS.filter((marker) => text.includes(marker));
          if (shown.length > 0) {
            leaks.push(`${key} -> ${shown.join(", ")}`);
          }
        }
        expect(leaks).toEqual([]);
        expect(await rowsOf(db, projectB)).toBe(before);
      } finally {
        await app.lifecycle.teardown();
        await rm(scratchDir, { recursive: true, force: true });
      }
    },
  );
});
