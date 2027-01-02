import { CaptureLogModel, MemberModel } from "@storyshelf/core/models";
import type { Build, Project } from "@storyshelf/core/schema";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createShelfApp } from "../index.tsx";
import { TAIL_LIMIT } from "../pages/build-attempt-model.ts";
import { stubAuth } from "../test-helpers/stub-auth.ts";
import { stubRunner } from "../test-runner.ts";

const T0 = "2026-01-01T00:00:00.000Z";
const BASE = "/projects/kit/builds/b1/attempts";

afterEach(() => {
  vi.restoreAllMocks();
});

/** A build with a failed attempt 1 (info, warn, error, a secret in fields) and a running attempt 2. */
async function setup(options: { testing?: boolean; lines?: number; auth?: boolean } = {}) {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  await db.insert(db.tables.projects, {
    id: "p1",
    name: "Kit",
    slug: "kit",
    gitDefaultBranch: "main",
    createdAt: T0,
    updatedAt: T0,
  } as Project);
  await db.insert(db.tables.builds, {
    id: "b1",
    projectId: "p1",
    gitSha: "sha-b1",
    gitBranch: "feature/y",
    status: "failed",
    createdAt: T0,
    updatedAt: T0,
  } as Build);
  const attempt = (id: string, attemptNo: number, patch: Record<string, unknown>) =>
    db.insert(db.tables.captureAttempts, {
      id,
      projectId: "p1",
      buildId: "b1",
      attemptNo,
      status: "failed",
      error: null,
      reqId: `req-${attemptNo}`,
      storyCount: 4,
      failedCount: 1,
      queuedAt: T0,
      startedAt: "2026-01-01T00:00:01.000Z",
      finishedAt: "2026-01-01T00:02:15.000Z",
      createdAt: T0,
      updatedAt: T0,
      ...patch,
    } as never);
  await attempt("a1", 1, { error: "page.goto: 404\n  at capture" });
  await attempt("a2", 2, { status: "running", finishedAt: null });
  const lines: [string, string, string | null][] = [
    ["info", "capture started", '{"browser":"chromium"}'],
    ["warn", "slow story", null],
    ["error", "page.goto: 404", '{"url":"https://x.test/?token=abc"}'],
    ...Array.from({ length: options.lines ?? 0 }, (_, i): [string, string, string | null] => [
      "info",
      `extra ${i}`,
      null,
    ]),
  ];
  for (const [index, [level, message, fields]] of lines.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- inserted in order
    await db.insert(db.tables.captureLogs, {
      id: `l${index}`,
      projectId: "p1",
      buildId: "b1",
      attemptId: "a1",
      seq: index + 1,
      level,
      message,
      fields,
      createdAt: new Date(
        Date.parse("2026-01-01T00:00:01.000Z") + (index + 1) * 1234,
      ).toISOString(),
    } as never);
  }
  await db.insert(db.tables.projects, {
    id: "p2",
    name: "Other",
    slug: "other",
    gitDefaultBranch: "main",
    createdAt: T0,
    updatedAt: T0,
  } as Project);
  await db.insert(db.tables.builds, {
    id: "b2",
    projectId: "p2",
    gitSha: "sha-b2",
    gitBranch: "main",
    status: "failed",
    createdAt: T0,
    updatedAt: T0,
  } as Build);
  const users = {
    admin: { id: "u-admin", email: "a@x.io", name: "Ada", role: "admin" as const },
    viewer: { id: "u-viewer", email: "v@x.io", name: "Vee", role: "member" as const },
    outsider: { id: "u-out", email: "o@x.io", name: "Out", role: "member" as const },
  };
  await new MemberModel(db).set("p1", users.viewer.id, "viewer");
  const stub = stubAuth(null, {
    check: async (request: Request) => {
      await Promise.resolve();
      const cookie = request.headers.get("cookie") ?? "";
      return (
        Object.entries(users).find(([key]) => cookie.includes(`storyshelf_session=${key}`))?.[1] ??
        null
      );
    },
  });
  return createShelfApp({
    ...(options.auth ? { auth: stub } : {}),
    ...(options.testing === false ? {} : { testing: { runner: stubRunner() } }),
    database: db,
    storage,
    logger: pino({ level: "silent" }),
  });
}

describe("the attempt list", () => {
  it("lists attempts with status, duration, counts and request id", async () => {
    const html = await (await (await setup()).request(BASE)).text();
    expect(html).toContain("Attempt 1");
    expect(html).toContain("2m 14s");
    expect(html).toContain("running");
    expect(html).toContain("req-2");
  });

  it("is 404 for an unknown build and is a testing route", async () => {
    const app = await setup();
    expect((await app.request("/projects/kit/builds/nope/attempts")).status).toBe(404);
    expect((await (await setup({ testing: false })).request(BASE)).status).toBe(404);
  });
});

describe("one attempt", () => {
  it("shows the error in an alert, the log rows and neighbour links", async () => {
    const html = await (await (await setup()).request(`${BASE}/1`)).text();
    expect(html).toContain("page.goto: 404");
    expect(html).toContain('role="alert"');
    expect(html).toContain('id="L3"');
    expect(html).toContain("+00:01.234");
    expect(html).toContain(`${BASE}/2`);
    expect(html).toContain("1 error");
    expect(html).toContain("1 warning");
    expect(html).toContain("3 lines");
    expect(html).toContain(`${BASE}/1/log.txt`);
  });

  it("redacts secrets in fields, and a secret-named key whole", async () => {
    const html = await (await (await setup()).request(`${BASE}/1`)).text();
    expect(html).toContain("url=");
    expect(html).not.toContain("token=abc");
  });

  it("filters by level through a link", async () => {
    const app = await setup();
    const warn = await (await app.request(`${BASE}/1?level=warn`)).text();
    expect(warn).toContain("slow story");
    expect(warn).toContain('id="L3"');
    expect(warn).not.toContain("capture started");
    const error = await (await app.request(`${BASE}/1?level=error`)).text();
    expect(error).not.toContain("slow story");
    expect(error).toContain('id="L3"');
    const rubbish = await (await app.request(`${BASE}/1?level=nope`)).text();
    expect(rubbish).toContain("capture started");
  });

  it("answers 404 for an unknown or malformed number and without testing", async () => {
    const app = await setup();
    for (const no of ["9", "0", "abc", "-1"]) {
      // oxlint-disable-next-line no-await-in-loop -- few requests
      expect((await app.request(`${BASE}/${no}`)).status).toBe(404);
    }
    expect((await (await setup({ testing: false })).request(`${BASE}/1`)).status).toBe(404);
  });

  it("renders only the last lines of a long log and points at log.txt", async () => {
    const app = await setup({ lines: TAIL_LIMIT + 50 });
    const html = await (await app.request(`${BASE}/1`)).text();
    expect(html).toContain(`Showing the last ${TAIL_LIMIT} of ${TAIL_LIMIT + 53} lines`);
    expect(html).not.toContain('id="L1"');
    expect(html).toContain(`id="L${TAIL_LIMIT + 53}"`);
    const text = await (await app.request(`${BASE}/1/log.txt`)).text();
    expect(text.trim().split("\n")).toHaveLength(TAIL_LIMIT + 53);
  });
});

describe("log.txt", () => {
  it("is plain text, not cached, with every line and redacted fields", async () => {
    const response = await (await setup()).request(`${BASE}/1/log.txt`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("private, no-cache");
    const text = await response.text();
    expect(text).toContain("    1 +00:01.234 INFO  capture started browser=chromium");
    expect(text).toContain("ERROR page.goto: 404");
    expect(text).not.toContain("token=abc");
  });

  it("is 404 for an unknown attempt and without testing", async () => {
    expect((await (await setup()).request(`${BASE}/7/log.txt`)).status).toBe(404);
    expect((await (await setup({ testing: false })).request(`${BASE}/1/log.txt`)).status).toBe(404);
  });
});

const as = (who: string) => ({ headers: { cookie: `storyshelf_session=${who}` } });

describe("access", () => {
  const paths = [BASE, `${BASE}/1`, `${BASE}/1/log.txt`];

  it("shows the pages to a viewer and an admin, never to an outsider or an anonymous visitor", async () => {
    const app = await setup({ auth: true });
    for (const path of paths) {
      // oxlint-disable-next-line no-await-in-loop -- few requests
      expect((await app.request(path, as("viewer"))).status).toBe(200);
      // oxlint-disable-next-line no-await-in-loop -- few requests
      expect((await app.request(path, as("admin"))).status).toBe(200);
      // oxlint-disable-next-line no-await-in-loop -- few requests
      expect((await app.request(path, as("outsider"))).status).toBe(404);
      // oxlint-disable-next-line no-await-in-loop -- few requests
      const anonymous = await app.request(path);
      expect(anonymous.status).toBe(302);
      expect(anonymous.headers.get("location")).toBe(
        `/auth/login?return_to=${encodeURIComponent(path)}`,
      );
    }
  });

  it("answers 404 for a build of another project", async () => {
    const app = await setup();
    for (const path of ["attempts", "attempts/1", "attempts/1/log.txt"]) {
      // oxlint-disable-next-line no-await-in-loop -- few requests
      expect((await app.request(`/projects/kit/builds/b2/${path}`)).status).toBe(404);
    }
  });

  it("answers 404 for a number beyond the column's range", async () => {
    const app = await setup();
    for (const no of ["2147483648", "99999999999999999999999"]) {
      // oxlint-disable-next-line no-await-in-loop -- few requests
      expect((await app.request(`${BASE}/${no}/log.txt`)).status).toBe(404);
    }
  });
});

describe("the review page", () => {
  it("loads no log lines, and links the latest attempt", async () => {
    const spy = vi.spyOn(CaptureLogModel.prototype, "listByAttempt");
    const html = await (await (await setup()).request("/projects/kit/builds/b1/diff")).text();
    expect(spy).not.toHaveBeenCalled();
    expect(html).toContain("attempt 2 of 2");
    expect(html).toContain(`${BASE}/2`);
    expect(html).toContain("All attempts");
    expect(html).not.toContain("Capture attempts");
  });
});
