/**
 * Live S3 storage test: a real cloud under `LIVE_CLOUD=1`, or the emulated tier under
 * `EMULATED_CLOUD=1` (#1143; `AWS_ENDPOINT_URL` names the emulator, required). Never an injected fake.
 *
 * Gated so hermetic `turbo test` never touches AWS or an emulator.
 * Bucket is pre-provisioned (manually or via `terraform apply` from
 * `deploy/terraform/aws`); this suite only owns keys under
 * a unique per-run prefix and deletes them afterwards.
 *
 * Required env when live:
 * - `S3_BUCKET` — existing bucket (from `terraform output -json` → `s3_bucket`)
 * - `AWS_REGION` — region (defaults to `us-east-1`)
 * - AWS credentials via the standard SDK chain (`AWS_ACCESS_KEY_ID` /
 *   `AWS_SECRET_ACCESS_KEY`, or an IAM role when running in AWS).
 */
import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createS3Storage } from "./index.ts";

// `LIVE_CLOUD` is strictly real providers; `EMULATED_CLOUD` is the emulated tier (docs/testing.md).
const LIVE = process.env["LIVE_CLOUD"] === "1" || process.env["EMULATED_CLOUD"] === "1";

// The emulated tier must reach an emulator, never the real service (#1143).
function assertEmulatorEndpoint(): void {
  const emulatedOnly = process.env["EMULATED_CLOUD"] === "1" && process.env["LIVE_CLOUD"] !== "1";
  if (emulatedOnly && !process.env["AWS_ENDPOINT_URL"]) {
    throw new Error(
      "EMULATED_CLOUD=1 requires AWS_ENDPOINT_URL; without it the suite would reach real AWS.",
    );
  }
}

function liveBucket(): string {
  const bucket = process.env["S3_BUCKET"];
  if (!bucket) {
    throw new Error("Live S3 test requires S3_BUCKET (terraform output: s3_bucket).");
  }
  return bucket;
}

function liveRegion(): string {
  return process.env["AWS_REGION"] ?? "us-east-1";
}

function runPrefix(): string {
  const run = process.env["GITHUB_RUN_ID"] ?? "local";
  return `live/${run}/${randomUUID()}`;
}

describe.skipIf(!LIVE)("s3 live (LIVE_CLOUD=1 or EMULATED_CLOUD=1)", () => {
  const prefix = runPrefix();
  let storage: StorageAdapter | undefined;

  function activeStorage(): StorageAdapter {
    if (!storage) {
      throw new Error("Live S3 harness not initialized");
    }
    return storage;
  }

  beforeAll(async () => {
    assertEmulatorEndpoint();
    storage = createS3Storage({ bucket: liveBucket(), prefix, region: liveRegion() });
    await expect(storage.lifecycle?.health()).resolves.toEqual({ ok: true });
  });

  afterAll(async () => {
    const target = activeStorage();
    const leftovers = await target.list("");
    for (const path of leftovers) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- cleanup is sequential by design
      await target.delete(path);
    }
    await target.lifecycle?.teardown();
  });

  it("writes, reads back, and deletes an object", async () => {
    const target = activeStorage();
    expect(await target.exists("hello.txt")).toBe(false);
    await target.write("hello.txt", Buffer.from("live-shelf", "utf8"));
    expect(await target.exists("hello.txt")).toBe(true);
    const body = await target.read("hello.txt");
    expect(body.toString("utf8")).toBe("live-shelf");
    await target.delete("hello.txt");
    expect(await target.exists("hello.txt")).toBe(false);
  });

  it("lists only keys under the run prefix", async () => {
    const target = activeStorage();
    await target.write("a/one.txt", Buffer.from("1", "utf8"));
    await target.write("a/two.txt", Buffer.from("2", "utf8"));
    const listed = await target.list("a/");
    expect(listed.toSorted()).toEqual(["a/one.txt", "a/two.txt"]);
    await target.delete("a/one.txt");
    await target.delete("a/two.txt");
  });

  it("round-trips binary bytes exactly", async () => {
    const target = activeStorage();
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    await target.write("blob.bin", bytes);
    expect(await target.read("blob.bin")).toEqual(bytes);
    await target.delete("blob.bin");
  });
});
