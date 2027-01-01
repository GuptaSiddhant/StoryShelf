import { and, eq, like, or } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { col } from "../models/columns.ts";
import { makeDatabase } from "./fake-adapters.ts";

describe("the fake database's or()", () => {
  it("matches a row when any branch holds, inside an and()", async () => {
    const { db } = makeDatabase();
    const { baselines } = db.tables;
    for (const [id, projectId, branch] of [
      ["1", "p", "main"],
      ["2", "p", "feat/a"],
      ["3", "p", "other"],
      ["4", "q", "main"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- seeded in order
      await db.insert(baselines, { id, projectId, branch });
    }
    const where = and(
      eq(col(baselines, "projectId"), "p"),
      or(eq(col(baselines, "branch"), "main"), like(col(baselines, "branch"), "feat/%")),
    );
    const rows = await db.list(baselines, where ? { where } : {});
    expect(rows.map((row) => row["id"])).toEqual(["1", "2"]);
  });
});
