import { makeDatabase, makeStorage, fakeImageEngine } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { adminSectionsShown, adminHref } from "../pages/admin-tabs.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";

const silentLogger = pino({ level: "silent" });

function runner() {
  return {
    metadata: { name: "mock", version: "0.0.0", kind: "mock", category: "capture-runner" as const },
    images: fakeImageEngine(),
    render: async () => ({ captures: [], failures: [] }),
    cancel: async () => {},
  } as never;
}

async function boot(options: { testing: boolean; auth: boolean }) {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const app = createShelfApp({
    database: db,
    storage,
    logger: silentLogger,
    ...(options.testing ? { testing: { runner: runner() } } : {}),
    ...(options.auth
      ? { auth: stubAuth({ id: "u1", email: "ada@example.com", name: "Ada", role: "admin" }) }
      : {}),
  });
  await app.lifecycle.setup();
  return app;
}

describe("adminSectionsShown", () => {
  it("offers Capture and AI usage only with testing, and AI only with a profile", () => {
    expect(adminSectionsShown({ testing: false, aiEnabled: true })).toEqual([
      "overview",
      "server",
      "storage",
      "deliveries",
      "git",
      "defaults",
    ]);
    expect(adminSectionsShown({ testing: true, aiEnabled: false })).toEqual([
      "overview",
      "server",
      "capture",
      "jobs",
      "storage",
      "deliveries",
      "git",
      "defaults",
    ]);
    expect(adminSectionsShown({ testing: true, aiEnabled: true })).toContain("ai");
  });

  it("puts the overview at /admin and the rest under it", () => {
    expect(adminHref("overview")).toBe("/admin");
    expect(adminHref("capture")).toBe("/admin/capture");
  });
});

describe("the Storage tab", () => {
  it.each([false, true])(
    "renders for a site admin (testing %s) and refuses a bad page",
    async (testing) => {
      const app = await boot({ testing, auth: true });
      const res = await app.request("/admin/storage");
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain("Retention");
      expect(html).toContain("not measured");
      const statuses = await Promise.all(
        ["?page=1", "?page=0", "?page=x"].map(
          async (query) => (await app.request(`/admin/storage${query}`)).status,
        ),
      );
      expect(statuses).toEqual([200, 400, 400]);
    },
  );
});

describe("the System sections", () => {
  it("list each section in one nav with one current entry, and a select for phones", async () => {
    const app = await boot({ testing: true, auth: false });
    for (const [path, label] of [
      ["/admin", "Overview"],
      ["/admin/server", "Server"],
      ["/admin/capture", "Capture"],
      ["/admin/git", "Git"],
      ["/admin/defaults", "Defaults"],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop -- few pages
      const html = await (await app.request(path)).text();
      expect(html, path).toContain('aria-label="System sections"');
      expect(html, path).toContain("data-subnav-select");
      expect(html, path).not.toContain('role="tablist"');
      expect(html, path).toMatch(
        new RegExp(`aria-current="page"[^>]*>(?:<svg.*?</svg>)?${label}<`, "u"),
      );
    }
  });

  it("keeps Invite a user in the header of every section while auth is on", async () => {
    const app = await boot({ testing: true, auth: true });
    for (const path of ["/admin", "/admin/server", "/admin/capture", "/admin/git"]) {
      // eslint-disable-next-line no-await-in-loop -- few pages
      const html = await (await app.request(path)).text();
      expect(html, path).toContain('href="/admin/invites/new"');
    }
    const open = await boot({ testing: true, auth: false });
    expect(await (await open.request("/admin")).text()).not.toContain("/admin/invites/new");
  });

  it("leaves Capture out of the list and answers 404 for it when testing is off", async () => {
    const app = await boot({ testing: false, auth: false });
    const html = await (await app.request("/admin")).text();
    expect(html).not.toContain('href="/admin/capture"');
    expect((await app.request("/admin/capture")).status).toBe(404);
  });

  it("shows the overview tiles with a link to each offered section", async () => {
    const app = await boot({ testing: true, auth: false });
    const html = await (await app.request("/admin")).text();
    expect(html).toContain('href="/admin/server"');
    expect(html).toContain('href="/admin/capture"');
    expect(html).toContain('href="/admin/git"');
  });
});

describe("the Deliveries section", () => {
  it("renders for a site admin, with testing on or off, and refuses a bad page", async () => {
    for (const testing of [true, false]) {
      // eslint-disable-next-line no-await-in-loop -- two boots
      const app = await boot({ testing, auth: false });
      // eslint-disable-next-line no-await-in-loop -- two requests
      const html = await (await app.request("/admin/deliveries")).text();
      expect(html).toContain("No failed deliveries");
      expect(html).toContain('href="/admin/deliveries"');
      // eslint-disable-next-line no-await-in-loop -- two requests
      expect((await app.request("/admin/deliveries?page=0")).status).toBe(400);
    }
  });

  it("puts a Deliveries tile on the overview", async () => {
    const app = await boot({ testing: false, auth: false });
    const html = await (await app.request("/admin")).text();
    expect(html).toContain("Open Deliveries");
  });
});

describe("the Jobs section", () => {
  it("renders for a site admin with testing on and is hidden with testing off", async () => {
    const on = await boot({ testing: true, auth: false });
    const res = await on.request("/admin/jobs");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Out of retries");
    const off = await boot({ testing: false, auth: false });
    expect((await off.request("/admin/jobs")).status).toBe(404);
  });

  it("refuses a member and an anonymous visitor, and shows an admin", async () => {
    const { db } = makeDatabase();
    const { storage } = makeStorage();
    const make = (user: { role: "admin" | "member" } | null) =>
      createShelfApp({
        database: db,
        storage,
        logger: silentLogger,
        testing: { runner: runner() },
        auth: stubAuth(user && { id: "u1", email: "a@example.com", name: "A", ...user }),
      });
    const admin = make({ role: "admin" });
    await admin.lifecycle.setup();
    expect((await admin.request("/admin/jobs")).status).toBe(200);
    expect((await make({ role: "member" }).request("/admin/jobs")).status).toBe(403);
    const anonymous = await make(null).request("/admin/jobs");
    expect(anonymous.status).toBe(302);
    expect(anonymous.headers.get("location")).toContain("/login");
  });

  it("answers 400 for a page that is not a whole number of 1 or more", async () => {
    const app = await boot({ testing: true, auth: false });
    const statuses = await Promise.all(
      ["abc", "0", "-1", "1e308", "2.5", "99999999999999999999"].map(
        async (page) => (await app.request(`/admin/jobs?page=${page}`)).status,
      ),
    );
    expect(statuses).toEqual([400, 400, 400, 400, 400, 400]);
    expect((await app.request("/admin/jobs?page=1")).status).toBe(200);
    expect((await app.request("/admin/jobs?page=10001")).status).toBe(200);
  });
});
