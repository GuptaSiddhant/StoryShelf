import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { getCsrfToken } from "../middleware/csrf.ts";
import { stubRunner } from "../test-runner.ts";

async function setup() {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const now = new Date().toISOString();
  await db.insert(db.tables.projects, {
    id: "p1",
    name: "Capture Project",
    slug: "capture-project",
    gitRepository: null,
    gitDefaultBranch: "main",
    createdAt: now,
    updatedAt: now,
  });
  const app = createShelfApp({
    testing: { runner: stubRunner() },
    database: db,
    storage,
    logger: pino({ level: "silent" }),
  });
  const save = async (fields: Record<string, string>) =>
    await app.request("/projects/capture-project/settings/capture", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-csrf-token": getCsrfToken(),
      },
      body: new URLSearchParams(fields).toString(),
    });
  const project = async () =>
    (await (await app.request("/api/v1/projects/capture-project")).json()) as {
      browser?: string;
      browsers?: string | null;
      modesAllowlist?: string | null;
      storybookUrlTtlSeconds?: number | null;
      pixelThreshold?: number;
      maxDiffRatio?: number;
    };
  const saveThresholds = async (fields: Record<string, string>) =>
    await app.request("/projects/capture-project/settings/thresholds", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-csrf-token": getCsrfToken(),
      },
      body: new URLSearchParams(fields).toString(),
    });
  return { app, save, saveThresholds, project };
}

describe("capture settings tab", () => {
  it("renders the browser controls and the allowlist", async () => {
    const { app } = await setup();
    const page = await app.request("/projects/capture-project/settings/capture");
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("Primary browser");
    expect(html).toContain('name="extra_firefox"');
    expect(html).toContain('name="modesAllowlist"');
    expect(html).toContain("Capture &amp; tests");
  });

  it("saves a primary engine plus extras and the mode allowlist", async () => {
    const { save, project } = await setup();
    const response = await save({
      browser: "chromium",
      extra_firefox: "firefox",
      extra_webkit: "webkit",
      modesAllowlist: "dark\n  mobile \n\n",
    });
    expect([204, 302]).toContain(response.status);
    expect(await project()).toMatchObject({
      browser: "chromium",
      browsers: '["chromium","firefox","webkit"]',
      modesAllowlist: '["dark","mobile"]',
    });
  });

  it("a single engine clears the list and an empty allowlist clears the filter", async () => {
    const { save, project } = await setup();
    await save({ browser: "chromium", extra_firefox: "firefox", modesAllowlist: "dark" });
    await save({ browser: "webkit", modesAllowlist: "" });
    expect(await project()).toMatchObject({
      browser: "webkit",
      browsers: null,
      modesAllowlist: null,
    });
  });

  it("rejects more than three engines and unusable mode names", async () => {
    const { save, project } = await setup();
    const tooMany = await save({
      browser: "chromium",
      extra_firefox: "firefox",
      extra_webkit: "webkit",
      extra_chrome: "chrome",
    });
    expect(tooMany.status).toBe(400);
    expect(await tooMany.text()).toContain("at most 3");

    const badMode = await save({ browser: "chromium", modesAllowlist: "***" });
    expect(badMode.status).toBe(400);
    expect(await badMode.text()).toContain("Invalid mode name");
    expect((await project()).browsers ?? null).toBeNull();
  });

  it("saves the signed URL lifetime, shows it, and clears it when emptied", async () => {
    const { app, save, project } = await setup();
    expect((await project()).storybookUrlTtlSeconds ?? null).toBeNull();
    expect([204, 302]).toContain(
      (await save({ browser: "chromium", storybookUrlTtlSeconds: "5400" })).status,
    );
    expect((await project()).storybookUrlTtlSeconds).toBe(5400);
    const html = await (await app.request("/projects/capture-project/settings/capture")).text();
    expect(html).toContain('name="storybookUrlTtlSeconds"');
    expect(html).toContain('value="5400"');
    expect(html).toContain('min="1050"');
    await save({ browser: "chromium", storybookUrlTtlSeconds: "" });
    expect((await project()).storybookUrlTtlSeconds ?? null).toBeNull();
  });

  it("rejects a signed URL lifetime below the slice floor, above 86400 seconds or not whole", async () => {
    const { save, project } = await setup();
    const responses = await Promise.all(
      ["59", "1049", "86401", "90.5", "soon"].map(
        async (bad) => await save({ browser: "chromium", storybookUrlTtlSeconds: bad }),
      ),
    );
    expect(responses.map((response) => response.status)).toEqual([400, 400, 400, 400, 400]);
    const bodies = await Promise.all(responses.map(async (response) => await response.text()));
    expect(bodies.every((body) => body.includes("1050"))).toBe(true);
    expect((await project()).storybookUrlTtlSeconds ?? null).toBeNull();
  });
});

describe("browser extras fragment", () => {
  it("leaves the primary out and keeps the ticks already made", async () => {
    const { app } = await setup();
    const res = await app.request(
      "/projects/capture-project/settings/capture/extras?browser=firefox&extra_webkit=webkit",
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('name="extra_firefox"');
    expect(html).toMatch(/name="extra_webkit"[^>]*checked|checked[^>]*name="extra_webkit"/u);
    expect(html).toContain('name="extra_chromium"');
  });

  it("refuses an unknown browser", async () => {
    const { app } = await setup();
    const res = await app.request("/projects/capture-project/settings/capture/extras?browser=nope");
    expect(res.status).toBe(400);
  });

  it("wires the primary select to the fragment", async () => {
    const { app } = await setup();
    const html = await (await app.request("/projects/capture-project/settings/capture")).text();
    expect(html).toContain('hx-get="/projects/capture-project/settings/capture/extras"');
    expect(html).toContain('id="browser-extras"');
  });
});

describe("diff thresholds", () => {
  it("shows the thresholds on the capture tab and saves them", async () => {
    const { app, saveThresholds, project } = await setup();
    const html = await (await app.request("/projects/capture-project/settings/capture")).text();
    expect(html).toContain('name="pixelThreshold"');
    const saved = await saveThresholds({ pixelThreshold: "0.2", maxDiffRatio: "0.01" });
    expect([200, 204, 302]).toContain(saved.status);
    expect(saved.headers.get("HX-Redirect") ?? saved.headers.get("location") ?? "").toContain(
      "/projects/capture-project/settings/capture#thresholds",
    );
    expect(await project()).toMatchObject({ pixelThreshold: 0.2, maxDiffRatio: 0.01 });
  });

  it("refuses a blank threshold and saves nothing", async () => {
    const { saveThresholds, project } = await setup();
    const before = await project();
    const refused = await saveThresholds({ pixelThreshold: "", maxDiffRatio: "0.01" });
    expect(refused.status).toBe(400);
    expect(await project()).toEqual(before);
  });

  it("refuses a value outside 0 to 1 and saves nothing", async () => {
    const { saveThresholds, project } = await setup();
    const before = await project();
    const refused = await saveThresholds({ pixelThreshold: "2", maxDiffRatio: "0.01" });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("from 0 to 1");
    expect(await project()).toEqual(before);
  });
});

async function post(app: App, fields: Record<string, string>) {
  return await app.request("/projects/capture-project/settings/capture/superseded", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-csrf-token": getCsrfToken(),
    },
    body: new URLSearchParams(fields).toString(),
  });
}
const flag = async (app: App) =>
  (
    (await (await app.request("/api/v1/projects/capture-project")).json()) as {
      cancelSuperseded?: boolean;
    }
  ).cancelSuperseded;

type App = Awaited<ReturnType<typeof setup>>["app"];

describe("cancel-superseded setting (ADR 0045)", () => {
  it("renders the toggle ticked by default", async () => {
    const { app } = await setup();
    const html = await (await app.request("/projects/capture-project/settings/capture")).text();
    expect(html).toContain("Cancel superseded builds");
    expect(html).toMatch(
      /name="cancelSuperseded"[^>]*checked|checked[^>]*name="cancelSuperseded"/u,
    );
    expect(html).toContain("Save superseded-build setting");
  });

  it("turns it off with an unticked box and on again", async () => {
    const { app } = await setup();
    expect((await post(app, {})).status).toBeLessThan(400);
    expect(await flag(app)).toBe(false);
    await post(app, { cancelSuperseded: "true" });
    expect(await flag(app)).toBe(true);
  });
});

const saveEnvironment = async (app: App, fields: Record<string, string>, csrf = getCsrfToken()) =>
  await app.request("/projects/capture-project/settings/capture/environment", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-csrf-token": csrf },
    body: new URLSearchParams(fields).toString(),
  });
const strict = async (app: App) =>
  (
    (await (await app.request("/api/v1/projects/capture-project")).json()) as {
      strictEnvironment?: boolean;
    }
  ).strictEnvironment;

describe("environment mismatch policy (ADR 0038)", () => {
  const box = /name="strictEnvironment"[^>]*checked|checked[^>]*name="strictEnvironment"/u;

  it("is off until an admin ticks it, and off again with an unticked box", async () => {
    const { app } = await setup();
    const page = async () =>
      await (await app.request("/projects/capture-project/settings/capture")).text();
    expect(await page()).toContain("Block the check on a mismatch");
    expect(await page()).not.toMatch(box);
    expect((await saveEnvironment(app, { strictEnvironment: "true" })).status).toBeLessThan(400);
    expect(await strict(app)).toBe(true);
    expect(await page()).toMatch(box);
    await saveEnvironment(app, {});
    expect(await strict(app)).toBe(false);
  });

  it("needs a CSRF token", async () => {
    const { app } = await setup();
    expect((await saveEnvironment(app, { strictEnvironment: "true" }, "wrong")).status).toBe(403);
    expect(await strict(app)).not.toBe(true);
  });

  it("is a field of the project API", async () => {
    const { app } = await setup();
    const response = await app.request("/api/v1/projects/capture-project", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ strictEnvironment: true }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ strictEnvironment: true });
  });
});
