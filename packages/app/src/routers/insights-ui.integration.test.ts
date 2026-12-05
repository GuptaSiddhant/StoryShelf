import { InsightModel } from "@storyshelf/core/models";
import { BuildModel } from "@storyshelf/core/models";
import { makeDatabase, makeStorage } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { createShelfApp } from "../index.tsx";
import { settleInsightJobs } from "../insights/job.ts";
import { fakeAi } from "../insights/test-support.ts";
import { getCsrfToken } from "../middleware/csrf.ts";
import { stubRunner } from "../test-runner.ts";

async function seed(aiProfile: string | null = "default") {
  const { db } = makeDatabase();
  const { storage } = makeStorage();
  const now = new Date().toISOString();
  await db.insert(db.tables.projects, {
    id: "p1",
    name: "P",
    slug: "p",
    gitRepository: null,
    gitDefaultBranch: "main",
    aiProfile,
    createdAt: now,
    updatedAt: now,
  });
  const build = await new BuildModel(db).create("p1", { gitSha: "abc", gitBranch: "main" });
  return { db, storage, build };
}

const app = (db: unknown, storage: unknown, withAi = true) =>
  createShelfApp({
    testing: { runner: stubRunner() },
    database: db as never,
    storage: storage as never,
    ...(withAi ? { ai: fakeAi() } : {}),
    logger: pino({ level: "silent" }),
  });

const form = (body: Record<string, string>) =>
  ({
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-csrf-token": getCsrfToken(),
    },
    body: new URLSearchParams(body).toString(),
  }) as const;

describe("AI settings tab", () => {
  it("hides the AI section when AI is not configured", async () => {
    const { db, storage } = await seed();
    const html = await (
      await app(db, storage, false).request("/projects/p/settings/general")
    ).text();
    expect(html).not.toContain('name="aiProfile"');
    expect(html).not.toContain('id="ai"');
  });

  it("lets a site admin choose a profile, rejects unknown ones and can turn AI off", async () => {
    const { db, storage } = await seed(null);
    const shelf = app(db, storage);
    expect(await (await shelf.request("/projects/p/settings/general")).text()).toContain(
      'name="aiProfile"',
    );
    const bad = await shelf.request("/projects/p/settings/ai", form({ aiProfile: "ghost" }));
    expect(bad.status).toBe(400);
    const ok = await shelf.request("/projects/p/settings/ai", form({ aiProfile: "thorough" }));
    expect([204, 302]).toContain(ok.status);
    expect(ok.headers.get("hx-redirect") ?? ok.headers.get("location") ?? "").toContain(
      "/settings/general#ai",
    );
    expect(
      ((await (await shelf.request("/api/v1/projects/p")).json()) as { aiProfile?: string })
        .aiProfile,
    ).toBe("thorough");
    await shelf.request("/projects/p/settings/ai", form({ aiProfile: "" }));
    expect(
      ((await (await shelf.request("/api/v1/projects/p")).json()) as { aiProfile?: string | null })
        .aiProfile ?? null,
    ).toBeNull();
  });
});

describe("build review insight panel", () => {
  it("is absent without AI or without a project profile", async () => {
    const off = await seed(null);
    expect(
      (await app(off.db, off.storage).request(`/projects/p/builds/${off.build.id}/insights/panel`))
        .status,
    ).toBe(404);
    const none = await seed();
    expect(
      (
        await app(none.db, none.storage, false).request(
          `/projects/p/builds/${none.build.id}/insights/panel`,
        )
      ).status,
    ).toBe(501);
  });

  it("generates through the form, renders the verdict as plain text and escapes output", async () => {
    const { db, storage, build } = await seed();
    const shelf = app(db, storage);
    const started = await shelf.request(
      `/projects/p/builds/${build.id}/insights/generate`,
      form({ force: "false" }),
    );
    expect(started.status).toBe(200);
    expect(await started.text()).toContain("Generating");
    await settleInsightJobs();
    const [row] = await new InsightModel(db).listForBuild(build.id, 1);
    await db.update(db.tables.insights, row!.id, {
      summary: "<script>alert(1)</script>",
      result: JSON.stringify({
        output: { items: [{ snapshotKey: "<b>k</b>", note: "n", severity: "low" }] },
        meta: {},
      }),
    });
    const html = await (
      await shelf.request(`/projects/p/builds/${build.id}/insights/panel`)
    ).text();
    expect(html).toContain("Needs review");
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain("<b>k</b>");
    expect(html).toContain("Regenerate");
  });

  it("shows the panel on the review page when the project has a profile", async () => {
    const { db, storage, build } = await seed();
    const html = await (
      await app(db, storage).request(`/projects/p/builds/${build.id}/diff`)
    ).text();
    expect(html).toContain("AI triage");
  });
});

describe("admin AI usage page", () => {
  it("lists usage by day and profile for site admins and 404s without AI", async () => {
    const { db, storage, build } = await seed();
    const shelf = app(db, storage);
    expect(await (await shelf.request("/admin/ai")).text()).toContain("No usage yet");
    await shelf.request(
      `/projects/p/builds/${build.id}/insights/generate`,
      form({ force: "false" }),
    );
    await settleInsightJobs();
    const html = await (await shelf.request("/admin/ai")).text();
    expect(html).toContain("By profile");
    expect(html).toContain("default");
    expect((await app(db, storage, false).request("/admin/ai")).status).toBe(404);
  });
});

describe("project health UI", () => {
  it("generates from the project page and shows the badge on the project card", async () => {
    const { db, storage } = await seed();
    const shelf = app(db, storage);
    const before = await (await shelf.request("/projects")).text();
    expect(before).not.toContain("health:");
    const started = await shelf.request(
      "/projects/p/insights/health/generate",
      form({ force: "false" }),
    );
    expect(started.status).toBe(200);
    expect(await started.text()).toContain("Generating");
    await settleInsightJobs();
    const panel = await (await shelf.request("/projects/p/insights/health/panel")).text();
    expect(panel).toContain("Healthy");
    expect(panel).toContain("Refresh health");
    const cards = await (await shelf.request("/projects")).text();
    expect(cards).toContain("Health: Healthy");
    expect(cards).toContain("90");
  });

  it("is hidden when AI is off for the project or the server", async () => {
    const off = await seed(null);
    expect(
      (await app(off.db, off.storage).request("/projects/p/insights/health/panel")).status,
    ).toBe(404);
    const none = await seed();
    expect(
      (await app(none.db, none.storage, false).request("/projects/p/insights/health/panel")).status,
    ).toBe(501);
  });

  it("shows the panel on the builds page", async () => {
    const { db, storage } = await seed();
    const html = await (await app(db, storage).request("/projects/p/settings/insights")).text();
    expect(html).toContain("Project health");
    expect(html).toContain("Generate health");
  });
});
