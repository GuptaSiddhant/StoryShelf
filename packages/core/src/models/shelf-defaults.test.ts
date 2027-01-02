import { describe, expect, it, vi } from "vitest";
import type { Logger } from "../logger.ts";
import { makeDatabase } from "../test-helpers/fake-adapters.ts";
import { ProjectModel } from "./project.ts";
import { ShelfDefaultsModel, ShelfDefaultsSchema } from "./shelf-defaults.ts";

function setup() {
  const { db } = makeDatabase();
  const logger = { warn: vi.fn() };
  const model = new ShelfDefaultsModel(db, logger as unknown as Logger);
  return { db, logger, model, projects: new ProjectModel(db, { projects: db.tables.projects }) };
}

async function store(db: ReturnType<typeof makeDatabase>["db"], settings: string): Promise<void> {
  await db.insert(db.tables.shelfDefaults, {
    id: "default",
    settings,
    updatedAt: "t",
    updatedBy: null,
  });
}

describe("ShelfDefaultsSchema", () => {
  it("accepts every copied setting and none of them", () => {
    expect(ShelfDefaultsSchema.parse({})).toEqual({});
    const all = {
      pixelThreshold: 0.2,
      maxDiffRatio: 0.02,
      browsers: ["chromium", "firefox"],
      viewports: [{ name: "desktop", width: 1280, height: 800 }],
      modesAllowlist: ["dark"],
      runA11y: false,
      runTests: true,
      executePlay: true,
      playTimeoutMs: 5000,
      detectUnstable: false,
      cancelSuperseded: false,
      reviewEnabled: false,
      reviewApprovals: 2,
      requireVerifiedDefault: false,
      storybookUrlTtlSeconds: 3600,
    };
    expect(ShelfDefaultsSchema.parse(all)).toEqual(all);
  });

  it("refuses what a project setting refuses", () => {
    expect(ShelfDefaultsSchema.safeParse({ reviewApprovals: 0 }).success).toBe(false);
    expect(ShelfDefaultsSchema.safeParse({ playTimeoutMs: 10 }).success).toBe(false);
    expect(ShelfDefaultsSchema.safeParse({ browsers: ["netscape"] }).success).toBe(false);
    expect(ShelfDefaultsSchema.safeParse({ browsers: [] }).success).toBe(false);
    expect(ShelfDefaultsSchema.safeParse({ storybookUrlTtlSeconds: 5 }).success).toBe(false);
    const twice = [
      { name: "a", width: 1, height: 1 },
      { name: "a", width: 2, height: 2 },
    ];
    expect(ShelfDefaultsSchema.safeParse({ viewports: twice }).success).toBe(false);
  });
});

describe("ShelfDefaultsModel", () => {
  it("returns {} when nothing is stored", async () => {
    expect(await setup().model.get()).toEqual({});
  });

  it("writes, replaces and reads back, recording who wrote it", async () => {
    const { db, model } = setup();
    await model.set({ reviewApprovals: 2 }, "user-1");
    await model.set({ pixelThreshold: 0.3 }, null);
    expect(await model.get()).toEqual({ pixelThreshold: 0.3 });
    expect(await db.list(db.tables.shelfDefaults)).toHaveLength(1);
    expect(await db.get(db.tables.shelfDefaults, "default")).toMatchObject({ updatedBy: null });
  });

  it("refuses an invalid or unknown key on write, naming it", async () => {
    const { model } = setup();
    await expect(model.set({ reviewApprovals: 0 }, "u")).rejects.toThrow(/reviewApprovals/u);
    await expect(model.set({ switchStories: true }, "u")).rejects.toThrow(/Invalid shelf default/u);
    await expect(model.set("x", "u")).rejects.toThrow(/Invalid shelf default/u);
  });

  it("lets a write win when another instance inserted the row first", async () => {
    const { db, model } = setup();
    const insert = db.insert.bind(db);
    let raced = false;
    db.insert = (async (
      table: Parameters<typeof insert>[0],
      values: Parameters<typeof insert>[1],
    ) => {
      if (!raced) {
        raced = true;
        await insert(table, { ...values, settings: "{}" });
        throw new Error("unique violation");
      }
      return await insert(table, values);
    }) as typeof db.insert;
    await model.set({ runA11y: false }, "u");
    expect(await model.get()).toEqual({ runA11y: false });
  });

  it("ignores an unknown key with a warning and drops an invalid one with a log line", async () => {
    const { db, logger, model } = setup();
    await store(db, JSON.stringify({ runA11y: false, reviewApprovals: 99, mystery: 1 }));
    expect(await model.get()).toEqual({ runA11y: false });
    expect(logger.warn).toHaveBeenCalledWith(
      { key: "mystery" },
      expect.stringContaining("unknown"),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ key: "reviewApprovals" }),
      expect.stringContaining("invalid"),
    );
  });

  it.each(["not json", "[1]"])(
    "treats unreadable stored JSON (%s) as no defaults",
    async (text) => {
      const { db, logger, model } = setup();
      await store(db, text);
      expect(await model.get()).toEqual({});
      expect(logger.warn).toHaveBeenCalled();
    },
  );

  it("works without a logger", async () => {
    const { db } = makeDatabase();
    await store(db, JSON.stringify({ nope: 1, reviewApprovals: 0 }));
    expect(await new ShelfDefaultsModel(db).get()).toEqual({});
  });
});

describe("ProjectModel.create with shelf defaults", () => {
  it("applies explicit, then shelf default, then database default", async () => {
    const { projects } = setup();
    const project = await projects.create(
      { name: "P", reviewApprovals: 3 },
      { defaults: { reviewApprovals: 2, pixelThreshold: 0.4, runA11y: false } },
    );
    expect(project.reviewApprovals).toBe(3);
    expect(project.pixelThreshold).toBe(0.4);
    expect(project.runA11y).toBe(false);
    expect(project.maxDiffRatio).toBe(0.01); // the database default applies
  });

  it("keeps an explicit false over a default true", async () => {
    const { projects } = setup();
    const project = await projects.create(
      { name: "P", runTests: false },
      { defaults: { runTests: true } },
    );
    expect(project.runTests).toBe(false);
  });

  it("copies and never inherits: a later change leaves the project alone", async () => {
    const { model, projects } = setup();
    await model.set({ reviewApprovals: 2 }, "u");
    const project = await projects.create({ name: "P" }, { defaults: await model.get() });
    await model.set({ reviewApprovals: 5 }, "u");
    expect((await projects.get(project.id))?.reviewApprovals).toBe(2);
  });

  it("stores list defaults the way the settings pages do", async () => {
    const { projects } = setup();
    const defaults = {
      browsers: ["chromium", "firefox", "chromium"],
      viewports: [{ name: "m", width: 375, height: 667 }],
      modesAllowlist: ["dark"],
    };
    const project = await projects.create({ name: "P" }, { defaults });
    expect(project.browser).toBe("chromium");
    expect(JSON.parse(project.browsers ?? "null")).toEqual(["chromium", "firefox"]);
    expect(JSON.parse(project.viewports ?? "null")).toEqual(defaults.viewports);
    expect(JSON.parse(project.modesAllowlist ?? "null")).toEqual(["dark"]);
    const single = await projects.create({ name: "Q" }, { defaults: { browsers: ["webkit"] } });
    expect(single).toMatchObject({ browser: "webkit", browsers: null });
  });

  it("writes nothing for settings neither input nor defaults give", async () => {
    const { db, projects } = setup();
    const insert = vi.spyOn(db, "insert");
    await projects.create({ name: "P" });
    const written = insert.mock.calls[0]?.[1];
    expect(written).toHaveProperty("name", "P");
    expect(written).not.toHaveProperty("reviewApprovals");
    expect(written).not.toHaveProperty("browser");
  });

  it("fails naming the default when the runner cannot capture a default target", async () => {
    const { projects } = setup();
    const assertTargets = vi.fn((targets: string[]) => {
      if (targets.includes("firefox")) {
        throw new Error("firefox is not offered by this capture runner");
      }
    });
    await expect(
      projects.create({ name: "P" }, { defaults: { browsers: ["firefox"] }, assertTargets }),
    ).rejects.toThrow(/shelf default "browsers".*firefox is not offered/u);
    const ok = await projects.create(
      { name: "P" },
      { defaults: { browsers: ["chromium"] }, assertTargets },
    );
    expect(ok.browser).toBe("chromium");
  });

  it("does not check explicit targets, which the caller already checked", async () => {
    const { projects } = setup();
    const assertTargets = vi.fn();
    const project = await projects.create(
      { name: "P", browsers: ["firefox"] },
      { defaults: { browsers: ["chromium"] }, assertTargets },
    );
    expect(project.browser).toBe("firefox");
    expect(assertTargets).not.toHaveBeenCalled();
  });
});
