import { createShelfLogger } from "@storyshelf/core/logger";
/** `TokenModel.touch` against node:sqlite: the hourly throttle is enforced by the SQL condition. */
import { TokenModel } from "@storyshelf/core/models";
import { expect, it } from "vitest";
import { createSqliteDatabase } from "./index.ts";

const silent = createShelfLogger({ level: "silent" });
const T0 = new Date("2026-01-15T12:00:00.000Z");

async function seeded(): Promise<{ model: TokenModel; id: string }> {
  const db = createSqliteDatabase(":memory:");
  await db.lifecycle?.setup({ config: {}, logger: silent });
  await db.insert(db.tables.projects, {
    id: "p1",
    name: "P",
    slug: "p",
    gitDefaultBranch: "main",
    createdAt: T0.toISOString(),
    updatedAt: T0.toISOString(),
  } as never);
  const model = new TokenModel(db);
  const token = await model.create("p1", { name: "ci", hash: "h1" });
  return { model, id: token.id };
}

it("writes the first use, then at most once an hour", async () => {
  const { model, id } = await seeded();
  const never = (await model.get("p1", id))!;
  expect(await model.touch(never, T0)).toBe(true);
  const used = (await model.get("p1", id))!;
  expect(used.lastUsedAt).toBe(T0.toISOString());
  expect(await model.touch(used, new Date(T0.getTime() + 30 * 60_000))).toBe(false);
  expect(await model.touch(used, new Date(T0.getTime() + 61 * 60_000))).toBe(true);
});

it("keeps a newer write when the caller's snapshot is stale", async () => {
  const { model, id } = await seeded();
  const stale = (await model.get("p1", id))!;
  await model.touch(stale, T0);
  expect(await model.touch(stale, new Date(T0.getTime() + 10 * 60_000))).toBe(false);
  const later = new Date(T0.getTime() + 2 * 3_600_000);
  const fresh = (await model.get("p1", id))!;
  await model.touch(fresh, later);
  // A snapshot from before both writes cannot move the time backwards or sideways.
  expect(await model.touch(stale, new Date(later.getTime() + 10 * 60_000))).toBe(false);
  expect((await model.get("p1", id))?.lastUsedAt).toBe(later.toISOString());
});
