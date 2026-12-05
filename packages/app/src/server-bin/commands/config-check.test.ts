import { describe, expect, it } from "vitest";
import { recordingIo } from "../__fixtures__/instance-dir.ts";
import { configCheck } from "./config-check.ts";

const SENTINEL = "sentinel-value-7c1f";

function ctxOf(env: NodeJS.ProcessEnv): Parameters<typeof configCheck>[0] {
  return { flags: { dir: "/nonexistent-dir" }, io: recordingIo(), env };
}

describe("configCheck", () => {
  it("passes with no file at all", async () => {
    expect(await configCheck(ctxOf({}))).toEqual({
      status: "pass",
      message:
        "No config file (storyshelf.server.jsonc): every setting comes from the environment or its default",
      config: { origin: "none", file: {} },
    });
  });

  it("passes a valid file and names where it came from", async () => {
    const check = await configCheck(ctxOf({ SHELF_SERVER_CONFIG_JSON: '{ "trustProxy": 1 }' }));
    expect(check).toMatchObject({
      status: "pass",
      message: "Config file is valid (SHELF_SERVER_CONFIG_JSON)",
      config: { file: { trustProxy: 1 } },
    });
  });

  it("fails a refused file without its values", async () => {
    const check = await configCheck(
      ctxOf({
        SHELF_SERVER_CONFIG_JSON: '{ "capture": { "concurrency": 2 } }',
        SHELF_CAPTURE_CONCURRENCY: SENTINEL,
      }),
    );
    expect(check.status).toBe("fail");
    expect(check.config).toBeUndefined();
    expect(check.message).toContain(
      "capture.concurrency: set in the config file and by SHELF_CAPTURE_CONCURRENCY",
    );
    expect(check.message).not.toContain(SENTINEL);
  });
});
