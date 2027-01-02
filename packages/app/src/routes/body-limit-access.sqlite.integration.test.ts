import { MemberModel, ProjectModel, TokenModel } from "@storyshelf/core/models";
import { makeStorage } from "@storyshelf/core/test-helpers";
import type { AuthUser, ProjectRole } from "@storyshelf/core/types";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { ROUTE_LIMITS } from "../middleware/body-limit.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { chunked } from "../test-helpers/test-chunked-body.ts";
import { stubRunner } from "../test-runner.ts";

const NOW = "2025-01-01T00:00:00.000Z";
const MIB = 1024 * 1024;
const logger = pino({ level: "silent" });
const dir = mkdtempSync(join(tmpdir(), "storyshelf-body-access-"));
const db = createSqliteDatabase(join(dir, "shelf.sqlite"));

const userOf = (id: string): AuthUser => ({
  id,
  email: `${id}@example.com`,
  name: id,
  role: "member",
});

/** An app whose session, if any, is `user`'s. */
function appFor(user: AuthUser | null): ReturnType<typeof createShelfApp> {
  return createShelfApp({
    database: db,
    storage: makeStorage().storage,
    auth: stubAuth(user),
    testing: { runner: stubRunner() },
    skippedBuilds: true,
    logger,
  });
}

let buildId = "";

/** A user, their role on the project (if any) and a token of theirs named by their id. */
async function seedUser(projectId: string, id: string, role: ProjectRole | null): Promise<void> {
  await db.insert(db.tables.users, {
    ...userOf(id),
    avatarUrl: null,
    lastLoginAt: null,
    createdAt: NOW,
  });
  if (role) await new MemberModel(db).set(projectId, id, role);
  const hash = createHash("sha256").update(`token-${id}`).digest("hex");
  await new TokenModel(db).create(projectId, { name: id, hash, userId: id });
}

beforeAll(async () => {
  await db.lifecycle?.setup({ config: {}, logger });
  const project = await new ProjectModel(db).create({ name: "Demo", gitRepository: "acme/demo" });
  await seedUser(project.id, "outsider", null);
  await seedUser(project.id, "viewer", "viewer");
  await seedUser(project.id, "developer", "developer");
  buildId = "build-1";
  await db.insert(db.tables.builds, {
    id: buildId,
    projectId: project.id,
    gitSha: "abc1234",
    gitBranch: "main",
    status: "pending",
    createdAt: NOW,
    updatedAt: NOW,
  });
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Row {
  key: string;
  method: string;
  pattern: string;
}

const ROWS: Row[] = Object.keys(ROUTE_LIMITS).map((key) => {
  const [method = "", pattern = ""] = key.split(" ");
  return { key, method, pattern };
});

const pathOf = (pattern: string): string =>
  pattern.replace(":slug", "demo").replace(":buildId", buildId);

/** A content type the route accepts, so that nothing but the role check can refuse it. */
function contentType(pattern: string): string {
  if (pattern.endsWith("/content")) return "multipart/form-data; boundary=x";
  return /\/(?:zip|import)$/u.test(pattern) ? "application/zip" : "application/json";
}

const CALLERS = [
  { caller: "no session and no token", user: null, token: null, allowed: [401, 404] },
  { caller: "an unknown token", user: null, token: "nobody", allowed: [401] },
  { caller: "a session with no role", user: userOf("outsider"), token: null, allowed: [403, 404] },
  { caller: "a viewer's session", user: userOf("viewer"), token: null, allowed: [403] },
  { caller: "a viewer's token", user: null, token: "token-viewer", allowed: [403] },
];

describe("authorizes a route with a raised limit before reading its body", () => {
  it.each(ROWS.flatMap((row) => CALLERS.map((who) => Object.assign({}, row, who))))(
    "$key refuses $caller and reads nothing",
    async ({ method, pattern, user, token, allowed }) => {
      const source = chunked(4 * MIB);
      const answer = await appFor(user).request(pathOf(pattern), {
        method,
        headers: {
          "content-type": contentType(pattern),
          ...(token && { authorization: `Bearer ${token}` }),
        },
        body: source.body,
        duplex: "half",
      } as RequestInit);
      expect(allowed).toContain(answer.status);
      expect(source.pulls()).toBe(0);
    },
  );
});

/** The two ways a developer signs a request. */
const DEVELOPER = [
  { by: "session", user: userOf("developer"), headers: {} as Record<string, string> },
  { by: "bearer token", user: null, headers: { authorization: "Bearer token-developer" } },
];

describe("an authorized developer's body still arrives whole", () => {
  it.each(DEVELOPER)("by $by: a build report over the default limit", async (who) => {
    const hashes = Array.from({ length: 20_000 }, (_, at) =>
      createHash("sha256").update(String(at)).digest("hex"),
    );
    const body = JSON.stringify({ hashes });
    expect(body.length).toBeGreaterThan(MIB);
    const answer = await appFor(who.user).request(
      pathOf("/api/v1/projects/:slug/builds/:buildId/dedup"),
      {
        method: "POST",
        headers: { "content-type": "application/json", ...who.headers },
        body: new Blob([body]).stream(),
        duplex: "half",
      } as RequestInit,
    );
    const { needed } = (await answer.json()) as { needed: string[] };
    expect(needed).toHaveLength(hashes.length);
  });

  it.each(DEVELOPER)("by $by: a file over the default limit", async (who) => {
    const file = Buffer.alloc(3 * MIB, who.by);
    const form = new FormData();
    form.set(createHash("sha256").update(file).digest("hex"), new Blob([file]));
    const answer = await appFor(who.user).request(
      pathOf("/api/v1/projects/:slug/builds/:buildId/content"),
      { method: "POST", headers: who.headers, body: form },
    );
    // A 200 says every byte arrived: the server checks the file against its hash.
    expect(answer.status).toBe(200);
  });
});
