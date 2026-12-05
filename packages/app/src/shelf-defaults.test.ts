import { createShelfLogger } from "@storyshelf/core/logger";
import { ShelfDefaultsModel } from "@storyshelf/core/models";
import { makeDatabase } from "@storyshelf/core/test-helpers";
import { describe, expect, it } from "vitest";
import { defaultsForCreate, readShelfDefaults } from "./shelf-defaults.ts";
import type { Store } from "./store.ts";

async function storeWith(testing: boolean) {
  const { db } = makeDatabase();
  const logger = createShelfLogger({ level: "silent" });
  await new ShelfDefaultsModel(db, logger).set({ pixelThreshold: 0.3, reviewApprovals: 2 }, null);
  return { db, store: { db, logger, testing } as unknown as Store };
}

describe("defaultsForCreate", () => {
  it("copies testing-only defaults when testing is on", async () => {
    const { store } = await storeWith(true);
    expect(await defaultsForCreate(store)).toEqual({ pixelThreshold: 0.3, reviewApprovals: 2 });
  });

  it("leaves testing-only defaults out when testing is off", async () => {
    const { store } = await storeWith(false);
    expect(await defaultsForCreate(store)).toEqual({ reviewApprovals: 2 });
  });

  it("reads the table once per store", async () => {
    const { store, db } = await storeWith(true);
    const first = await readShelfDefaults(store);
    await new ShelfDefaultsModel(db).set({}, null);
    expect(await readShelfDefaults(store)).toBe(first);
  });
});
