import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { stubRunner } from "../test-runner.ts";

const apps: ReturnType<typeof createShelfApp>[] = [];
afterEach(async () => {
  await Promise.allSettled(apps.splice(0).map(async (app) => await app.lifecycle.teardown()));
});

const USER = { id: "u1", email: "a@example.com", name: "Ada", role: "admin" } as const;
const IMAGE = "/api/v1/projects/p1/builds/b1/snapshots/s1/image";

function countingApp() {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  let checks = 0;
  const auth = stubAuth(USER, {
    check: () => {
      checks += 1;
      return Promise.resolve(USER);
    },
  });
  const app = createShelfApp({
    database: db,
    storage,
    auth,
    logger: pino({ level: "silent" }),
    testing: { runner: stubRunner() },
  });
  apps.push(app);
  return { app, checks: () => checks };
}

describe("one session read per request", () => {
  it("reads the session once for a snapshot image request, whatever asks for it", async () => {
    const { app, checks } = countingApp();
    await app.request(IMAGE, { headers: { cookie: "better-auth.session_token=abc" } });
    expect(checks()).toBe(1);
  });

  it("reads it again on the next request: nothing is kept across requests", async () => {
    const { app, checks } = countingApp();
    const init = { headers: { cookie: "better-auth.session_token=abc" } };
    await app.request(IMAGE, init);
    await app.request(IMAGE, init);
    expect(checks()).toBe(2);
  });

  it("ignores the cookie when an Authorization header is present", async () => {
    const { app, checks } = countingApp();
    await app.request(IMAGE, {
      headers: { cookie: "better-auth.session_token=abc", authorization: "Bearer nope" },
    });
    expect(checks()).toBe(0);
  });
});
