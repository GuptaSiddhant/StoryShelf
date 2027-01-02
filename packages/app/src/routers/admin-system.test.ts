import { createShelfAuth } from "@storyshelf/auth";
import { BuildModel, ProjectModel, SnapshotModel, UserModel } from "@storyshelf/core/models";
import { makeDatabase, makeStorage, fakeImageEngine } from "@storyshelf/core/test-helpers";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubAuth } from "../test-helpers/stub-auth.ts";

const silentLogger = pino({ level: "silent" });

function sessionAuth(role: "admin" | "member") {
  const user = { id: "user_1", email: "ada@example.com", name: "Ada", role };
  return stubAuth(user);
}

function brokenLifecycle(message: string): {
  setup: () => Promise<void>;
  teardown: () => Promise<void>;
  health: () => Promise<{ ok: boolean }>;
} {
  return {
    setup: async (): Promise<void> => {
      await Promise.resolve();
      throw new Error(message);
    },
    teardown: async (): Promise<void> => {
      await Promise.resolve();
    },
    health: async () => ({ ok: true }),
  };
}

function inProcessRunner() {
  return {
    metadata: { name: "mock", version: "0.0.0", kind: "mock", category: "capture-runner" as const },
    images: fakeImageEngine(),
    render: async () => ({ captures: [], failures: [] }),
    cancel: async () => {},
  } as never;
}

describe("admin system page capture sizing", () => {
  it("shows the detected hardware and auto-sized concurrency for an in-process queue", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      testing: { runner: inProcessRunner() },
    });
    await app.lifecycle.setup();
    const html = await (await app.request("/admin/capture")).text();
    expect(html).toContain("Capture host");
    expect(html).toContain("builds at once");
    expect(html).toContain("(auto)");
    expect(html).toContain("pages per build");
  });

  it("marks an explicit testing.concurrency as configured", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      testing: { runner: inProcessRunner(), concurrency: 3 },
    });
    await app.lifecycle.setup();
    const html = await (await app.request("/admin/capture")).text();
    expect(html).toContain("builds at once 3 (configured)");
  });

  it("omits the line when capture is not in-process", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({ database: db, storage, logger: silentLogger });
    await app.lifecycle.setup();
    const html = await (await app.request("/admin/server")).text();
    expect(html).not.toContain("Capture host");
  });
});

describe("admin system page", () => {
  it("is open with adapter rows when auth is disabled", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({ database: db, storage, logger: silentLogger });
    await app.lifecycle.setup();
    const response = await app.request("/admin/server");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("System");
    expect(html).toContain("database");
    expect(html).toContain("storage");
    expect(html).toContain('href="/admin"');
  });

  it("forbids non-admin members when auth is enabled", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      auth: sessionAuth("member"),
      logger: silentLogger,
    });
    await app.lifecycle.setup();
    const response = await app.request("/admin/server");
    expect(response.status).toBe(403);
  });

  it("allows site admins and shows the version", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      auth: sessionAuth("admin"),
      logger: silentLogger,
    });
    await app.lifecycle.setup();
    const response = await app.request("/admin/server");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Adapters");
    expect(html).toContain("0.0.0");
  });

  it("hides the sidebar link from non-admin members", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      auth: sessionAuth("member"),
      logger: silentLogger,
    });
    await app.lifecycle.setup();
    const html = await (await app.request("/projects")).text();
    expect(html).not.toContain('href="/admin"');
  });

  it("surfaces setup failures as failed rows", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const broken = { ...db, lifecycle: brokenLifecycle("db down") };
    const app = createShelfApp({ database: broken, storage, logger: silentLogger });
    await app.lifecycle.ready;
    const response = await app.request("/admin/server");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("failed");
    expect(html).toContain("db down");
  });

  it("never leaks secret or admin token values", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      config: {
        secret: "s3cr3t-value-of-at-least-32-characters",
        adminToken: "admintoken-value-of-at-least-32-characters",
      },
    });
    await app.lifecycle.setup();
    const html = await (await app.request("/admin/server")).text();
    expect(html).not.toContain("s3cr3t-value-of-at-least-32-characters");
    expect(html).not.toContain("admintoken-value-of-at-least-32-characters");
  });

  it("shows engine login methods as read-only badges", async () => {
    const db = createSqliteDatabase(":memory:");
    await db.lifecycle?.setup({ config: {}, logger: silentLogger });
    const shelf = createShelfAuth({
      db,
      secret: "spike-secret-that-is-long-enough-123456",
      baseURL: "http://localhost:3000",
    });
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      auth: shelf.adapter,
      logger: silentLogger,
    });
    const signup = await shelf.adapter.issueInvite({
      email: "ada@example.com",
      name: "Ada",
      role: "member",
    });
    const created = await shelf.adapter.acceptInvite({
      inviteId: signup.inviteId,
      token: signup.token,
      password: "hunter2hunter2",
    });
    expect(created.email).toBe("ada@example.com");
    await new UserModel(db).upsert({
      id: created.id,
      email: "ada@example.com",
      name: "Ada",
      role: "admin",
    });
    const form = new FormData();
    form.set("email", "ada@example.com");
    form.set("password", "hunter2hunter2");
    const login = await app.request("/auth/engine/login", {
      method: "POST",
      headers: { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" },
      body: form,
    });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const page = await app.request("/admin/server", { headers: { cookie } });
    expect(page.status).toBe(200);
    // Password method label renders as a badge; no secret material leaks.
    expect(await page.text()).toContain(">Email<");
  });
});

describe("admin system page: default-branch verification (#910)", () => {
  it("lists the projects that turned verification off", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      testing: { runner: inProcessRunner() },
    });
    await app.lifecycle.setup();
    const create = async (body: Record<string, unknown>) =>
      await app.request("/api/v1/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    await create({ name: "Verified" });
    expect(await (await app.request("/admin")).text()).not.toContain("counted unverified");
    await create({ name: "Trusting", requireVerifiedDefault: false });
    const html = await (await app.request("/admin")).text();
    expect(html).toContain("Default-branch builds counted unverified");
    expect(html).toContain('href="/projects/trusting/settings/tests"');
    expect(html).not.toContain('href="/projects/verified/settings/tests"');
  });
});

describe("admin system page: environment migrations (#327)", () => {
  it("names the projects whose baselines recently moved to a new capture environment", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      testing: { runner: inProcessRunner() },
    });
    await app.lifecycle.setup();
    const project = await new ProjectModel(db).create({ name: "Web" });
    const build = await new BuildModel(db).create(project.id, {
      gitBranch: "main",
      gitSha: "a",
      isDefault: true,
    });
    const snapshot = await new SnapshotModel(db).create(project.id, build.id, {
      storyId: "a",
      storyName: "A",
      storyTitle: "A",
      screenshotPath: "a.png",
      viewportName: "desktop",
      viewportWidth: 1280,
      viewportHeight: 720,
    });
    const title = "Baselines migrated to a new capture environment";
    expect(await (await app.request("/admin")).text()).not.toContain(title);

    const envChange = JSON.stringify({ changed: ["browserVersion"], from: null, to: {} });
    await new SnapshotModel(db).update(snapshot.id, { envChange });
    const html = await (await app.request("/admin")).text();
    expect(html).toContain(title);
    expect(html).toContain(`href="/projects/web/builds/${build.id}/diff"`);
    expect(html).toContain("1 snapshot)");
    // The builds list counts it too.
    expect(await (await app.request("/projects/web/builds")).text()).toContain(
      "1 environment migration",
    );
  });
});

describe("admin overview tiles", () => {
  it("offers the Capture tile with testing and hides it without", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const withTesting = createShelfApp({
      database: db,
      storage,
      logger: silentLogger,
      testing: { runner: inProcessRunner() },
    });
    await withTesting.lifecycle.setup();
    expect(await (await withTesting.request("/admin")).text()).toContain("Open Capture");

    const hosting = createShelfApp({ database: db, storage, logger: silentLogger });
    await hosting.lifecycle.setup();
    const html = await (await hosting.request("/admin")).text();
    expect(html).toContain("Open Server");
    expect(html).not.toContain("Open Capture");
  });
});

describe("admin Server page version card", () => {
  it("shows the running version, with the latest unknown for a source run, without calling out", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const app = createShelfApp({ database: db, storage, logger: silentLogger });
    await app.lifecycle.setup();
    const html = await (await app.request("/admin/server")).text();
    expect(html).toContain("Version and upgrades");
    expect(html).toContain("does not run a published release");
    const overview = await (await app.request("/admin")).text();
    expect(overview).not.toContain("Upgrade available");
  });
});
