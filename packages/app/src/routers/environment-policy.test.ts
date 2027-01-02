import { BuildModel, ProjectModel } from "@storyshelf/core/models";
import type { Project } from "@storyshelf/core/schema";
import { createTestProject, makeDatabase } from "@storyshelf/core/test-helpers";
import { pino } from "pino";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requested = vi.hoisted(() => [] as string[]);
const store = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("../git-status.ts", () => ({
  requestBuildState: vi.fn(async (buildId: string) => {
    requested.push(buildId);
    await Promise.resolve();
  }),
}));
vi.mock("../store.ts", () => ({ getStore: () => store.current }));

const { refreshEnvironmentPolicy } = await import("./environment-policy.ts");

async function setup() {
  const { db } = makeDatabase();
  store.current = { db, logger: pino({ level: "silent" }) };
  const project = await createTestProject(db, db.tables);
  const strict = await new ProjectModel(db).update(project.id, { strictEnvironment: true });
  const add = async (gitBranch: string, minute: number): Promise<string> => {
    const build = await new BuildModel(db).create(project.id, {
      gitSha: `sha${String(minute)}`,
      gitBranch,
      isDefault: gitBranch === "main",
    });
    const createdAt = `2026-01-01T00:0${String(minute)}:00.000Z`;
    await db.update(db.tables.builds, build.id, { createdAt } as never);
    return build.id;
  };
  await add("feature/a", 1);
  const newestA = await add("feature/a", 2);
  const newestB = await add("feature/b", 3);
  await add("main", 4);
  return { project, strict, newest: [newestA, newestB] };
}

describe("a change of the environment mismatch policy", () => {
  beforeEach(() => {
    requested.length = 0;
  });

  it("asks for the newest build of each feature branch, turned on or off", async () => {
    const { project, strict, newest } = await setup();
    expect(await refreshEnvironmentPolicy(project, strict)).toBe(2);
    expect(requested.toSorted()).toEqual(newest.toSorted());
    requested.length = 0;
    expect(await refreshEnvironmentPolicy(strict, project)).toBe(2);
    expect(requested.toSorted()).toEqual(newest.toSorted());
  });

  it("asks for nothing when the save did not change it", async () => {
    const { project, strict } = await setup();
    expect(await refreshEnvironmentPolicy(strict, strict)).toBe(0);
    const unset = { ...project, strictEnvironment: undefined } as unknown as Project;
    expect(await refreshEnvironmentPolicy(unset, { ...project, strictEnvironment: false })).toBe(0);
    expect(requested).toEqual([]);
  });

  it("does not fail the save when the lookup fails", async () => {
    const { project, strict } = await setup();
    store.current = { db: { tables: {} }, logger: pino({ level: "silent" }) };
    expect(await refreshEnvironmentPolicy(project, strict)).toBe(0);
  });
});
