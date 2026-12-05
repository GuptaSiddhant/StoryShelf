/** `delivery_log` (#1527) arrives by expand step: an old database gains it, rows stay. */
import { createShelfLogger } from "@storyshelf/core/logger";
import { DeliveryLogModel } from "@storyshelf/core/models";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSqliteDatabase } from "./index.ts";

const silent = createShelfLogger({ level: "silent" });
let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "storyshelf-delivery-log-upgrade-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("delivery_log on SQLite", () => {
  it("appears on an existing database, keeps its rows and survives a second open", async () => {
    const path = join(dir, "old.db");
    const old = new DatabaseSync(path);
    old.exec(readFileSync(new URL("test-fixtures/pre-449.sql", import.meta.url), "utf8"));
    old.close();
    const open = async () => {
      const db = createSqliteDatabase(path);
      await db.lifecycle?.setup({ config: {}, logger: silent });
      return db;
    };
    const first = await open();
    const project = (await first.list(first.tables.projects, { limit: 1 }))[0] as { id: string };
    await new DeliveryLogModel(first).record({
      projectId: project.id,
      targetKind: "webhook",
      targetId: "w1",
      event: "build:approved",
      outcome: "failed",
      httpStatus: 500,
      error: "boom",
    });
    await first.lifecycle?.teardown();
    const second = await open();
    expect(await second.count(second.tables.deliveryLog)).toBe(1);
    await second.lifecycle?.teardown();
  });

  it("is created on a fresh database", async () => {
    const db = createSqliteDatabase(":memory:");
    await db.lifecycle?.setup({ config: {}, logger: silent });
    expect(await db.count(db.tables.deliveryLog)).toBe(0);
    await db.lifecycle?.teardown();
  });
});
