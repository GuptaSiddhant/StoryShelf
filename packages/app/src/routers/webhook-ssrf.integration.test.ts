/**
 * SSRF through a webhook URL at save time, over the API and the settings form (threat model 6.1), and
 * through a capture target that spells out a browser endpoint. The refusal names no address and
 * nothing is stored. Delivery is guarded again: `packages/core/src/integrations/outbound-abuse.test.ts`.
 */
import { WebhookModel } from "@storyshelf/core/models";
import {
  createTestProject,
  makeDatabase,
  makeStorage,
  publicNetworkForTests,
} from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { getCsrfToken } from "../middleware/csrf.ts";
import { stubRunner } from "../test-runner.ts";

const SECRET = "webhook-ssrf-secret-webhook-ssrf-secret";

const cleanups: (() => unknown)[] = [];
beforeEach(() => {
  // Every name resolves to a public address, so what refuses is the address written in the URL.
  cleanups.push(publicNetworkForTests());
});
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(async (cleanup) => await cleanup()));
});

async function boot() {
  const { db } = makeDatabase();
  const project = await createTestProject(db, db.tables, { name: "web" });
  const app = createShelfApp({
    database: db,
    storage: makeStorage().storage,
    logger: pino({ level: "silent" }),
    config: { secret: SECRET },
    testing: { runner: stubRunner() },
  });
  cleanups.push(async () => await app.lifecycle.teardown());
  const stored = async (): Promise<number> =>
    (await new WebhookModel(db, { webhooks: db.tables.webhooks }, SECRET).list(project.id)).length;
  return { app, stored };
}

const REFUSED = [
  "https://127.0.0.1/hook",
  "https://2130706433/hook",
  "https://0177.0.0.1/hook",
  "https://[::1]/hook",
  "https://[::ffff:169.254.169.254]/latest/meta-data/",
  "https://169.254.169.254/latest/meta-data/",
  "https://[fd00:ec2::254]/latest/meta-data/",
  "https://metadata.google.internal/computeMetadata/v1/",
  "https://10.0.0.1/hook",
  "https://192.168.1.1/hook",
  "http://hooks.example/hook",
  "https://user:SENTINEL@hooks.example/hook",
  "file:///etc/passwd",
];

describe("saving a webhook that points inside the network", () => {
  it.each(REFUSED)("the API refuses %s and stores nothing", async (url) => {
    const { app, stored } = await boot();
    const response = await app.request("/api/v1/projects/web/webhooks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
    });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toMatch(/SENTINEL|whsec_/u);
    expect(await stored()).toBe(0);
  });

  it.each(REFUSED)("the settings form refuses %s and stores nothing", async (url) => {
    const { app, stored } = await boot();
    const response = await app.request("/projects/web/settings/webhooks", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-csrf-token": getCsrfToken(SECRET, "default"),
      },
      body: new URLSearchParams({ url }).toString(),
    });
    // Read the refusal, so a 403 or 404 that stores nothing cannot pass for the guard's answer.
    const body = await response.text();
    expect(body).toMatch(/URL refused|URL must use http or https/u);
    expect(body).not.toMatch(/whsec_/u);
    expect(await stored()).toBe(0);
  });

  it("accepts a public https URL, so the refusals above are the guard's", async () => {
    const { app, stored } = await boot();
    const response = await app.request("/api/v1/projects/web/webhooks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://hooks.example/hook" }),
    });
    expect(response.status).toBe(201);
    expect(await stored()).toBe(1);
  });
});

describe("a project naming its own remote browser endpoint", () => {
  it.each([
    "ws://169.254.169.254/",
    "chromium@ws://127.0.0.1:9222",
    "chromium@127.0.0.1",
    "chromium@http://10.0.0.1:9222/json/version",
  ])("is refused: %s is not a capture target", async (target) => {
    const { app } = await boot();
    for (const body of [{ browser: target }, { browsers: [target] }]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- two spellings of one setting, in order
      const response = await app.request("/api/v1/projects/web", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
  });
});
