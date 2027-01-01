import { createShelfLogger } from "@storyshelf/core/logger";
import { previousBaselineContractSuite } from "@storyshelf/core/test-helpers";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSqliteDatabase } from "./index.ts";

previousBaselineContractSuite("SQLite (two connections to one file)", async (use) => {
  const dir = mkdtempSync(join(tmpdir(), "storyshelf-previous-baseline-"));
  const path = join(dir, "test.sqlite");
  const [first, second] = [createSqliteDatabase(path), createSqliteDatabase(path)];
  try {
    const logger = createShelfLogger({ level: "silent" });
    await first.lifecycle?.setup({ config: {}, logger });
    await second.lifecycle?.setup({ config: {}, logger });
    await use({ first, second });
  } finally {
    await first.lifecycle?.teardown();
    await second.lifecycle?.teardown();
    rmSync(dir, { recursive: true, force: true });
  }
});
