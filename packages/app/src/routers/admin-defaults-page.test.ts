import { createShelfLogger } from "@storyshelf/core/logger";
import { ShelfDefaultsModel } from "@storyshelf/core/models";
import {
  createTestProject,
  fakeImageEngine,
  makeDatabase,
  makeStorage,
} from "@storyshelf/core/test-helpers";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { PAGE_ROUTE_CLASSES } from "../routes/page-routes.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";

const silent = createShelfLogger({ level: "silent" });
const COOKIE = "storyshelf_session=s1";

function runner() {
  return {
    metadata: { name: "mock", version: "0.0.0", kind: "mock", category: "capture-runner" as const },
    images: fakeImageEngine(),
    render: async () => ({ captures: [], failures: [] }),
    cancel: async () => {},
  } as never;
}

async function seed(options: { role?: "admin" | "member"; testing?: boolean } = {}) {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const app = createShelfApp({
    database: db,
    storage,
    logger: silent,
    auth: stubAuth({ id: "u1", email: "a@b.c", name: "A", role: options.role ?? "admin" }),
    ...(options.testing ? { testing: { runner: runner() } } : {}),
  } as never);
  await app.lifecycle.setup();
  return { app, db };
}

async function session(seeded: Awaited<ReturnType<typeof seed>>) {
  const html = await (
    await seeded.app.request("/admin/defaults", { headers: { cookie: COOKIE } })
  ).text();
  const token = /name="csrf-token" content="(?<t>[^"]+)"/u.exec(html)?.groups?.["t"] ?? "";
  const post = async (fields: Record<string, string>, withToken = true) =>
    await seeded.app.request("/admin/defaults", {
      method: "POST",
      headers: {
        cookie: COOKIE,
        "sec-fetch-site": "same-origin",
        "content-type": "application/x-www-form-urlencoded",
        ...(withToken ? { "x-csrf-token": token } : {}),
      },
      body: new URLSearchParams(fields).toString(),
    });
  return { post, html };
}

describe("System → Defaults", () => {
  it("is classed hosting", () => {
    expect(PAGE_ROUTE_CLASSES["GET /admin/defaults"]).toBe("hosting");
    expect(PAGE_ROUTE_CLASSES["POST /admin/defaults"]).toBe("hosting");
  });

  it("is for site admins only", async () => {
    const { app } = await seed({ role: "member" });
    expect((await app.request("/admin/defaults")).status).toBe(403);
  });

  it("refuses a save without a CSRF token", async () => {
    const browser = await session(await seed());
    expect((await browser.post({ reviewApprovals: "2" }, false)).status).toBe(403);
  });

  it("saves a default, shows it, and clears it back to Not set", async () => {
    const seeded = await seed();
    const browser = await session(seeded);
    expect(
      (await browser.post({ reviewApprovals: "3", reviewEnabled: "false" })).status,
    ).toBeLessThan(400);
    const model = new ShelfDefaultsModel(seeded.db);
    expect(await model.get()).toEqual({ reviewApprovals: 3, reviewEnabled: false });
    const page = await (
      await seeded.app.request("/admin/defaults", { headers: { cookie: COOKIE } })
    ).text();
    expect(page).toContain('value="3"');
    await browser.post({ reviewApprovals: "", reviewEnabled: "" });
    expect(await model.get()).toEqual({});
  });

  it("re-renders a refusal naming the key, and keeps what was typed", async () => {
    const seeded = await seed();
    const browser = await session(seeded);
    const res = await browser.post({ reviewApprovals: "99" });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("reviewApprovals");
    expect(html).toContain('value="99"');
    expect(await new ShelfDefaultsModel(seeded.db).get()).toEqual({});
  });

  it("hides capture fields while testing is off, and keeps their stored values", async () => {
    const seeded = await seed();
    await new ShelfDefaultsModel(seeded.db).set({ pixelThreshold: 0.3 }, null);
    const browser = await session(seeded);
    expect(browser.html).not.toContain('name="pixelThreshold"');
    expect(browser.html).toContain('name="reviewApprovals"');
    await browser.post({ reviewApprovals: "2" });
    expect(await new ShelfDefaultsModel(seeded.db).get()).toEqual({
      pixelThreshold: 0.3,
      reviewApprovals: 2,
    });
  });

  it("shows capture fields with testing on, and how many projects differ", async () => {
    const seeded = await seed({ testing: true });
    await createTestProject(seeded.db, seeded.db.tables, { name: "one" });
    await new ShelfDefaultsModel(seeded.db).set({ pixelThreshold: 0.3 }, null);
    const html = await (
      await seeded.app.request("/admin/defaults", { headers: { cookie: COOKIE } })
    ).text();
    expect(html).toContain('name="pixelThreshold"');
    expect(html).toContain("1 existing project differs");
  });

  it("marks a project setting that differs from the shelf default", async () => {
    const seeded = await seed({ testing: true });
    await createTestProject(seeded.db, seeded.db.tables, { name: "one" });
    const page = async () =>
      await (
        await seeded.app.request("/projects/one/settings/capture", { headers: { cookie: COOKIE } })
      ).text();
    expect(await page()).not.toContain("Differs from the shelf default");
    await new ShelfDefaultsModel(seeded.db).set({ pixelThreshold: 0.3 }, null);
    expect(await page()).toContain("Differs from the shelf default (0.3)");
  });
});
