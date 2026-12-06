import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
import { makeStorage } from "@storyshelf/core/test-helpers";
import { describe, expect, it, vi } from "vitest";
import { storageFrom, type StorageFactories } from "./storage.ts";

function factories() {
  const s3 = vi.fn((_options: unknown): StorageAdapter => makeStorage().storage);
  const local = vi.fn((_dataDir: string): StorageAdapter => makeStorage().storage);
  return { s3, local, set: { s3, local } satisfies StorageFactories };
}

describe("storageFrom", () => {
  it("uses S3 with the file's bucket, the endpoint and the region", () => {
    const { s3, local, set } = factories();
    const chosen = storageFrom(
      { storage: { kind: "s3", bucket: "demo-bucket" } },
      { AWS_ENDPOINT_URL_S3: "https://t3.storage.dev/some/path?token=x", AWS_REGION: "eu-west-1" },
      "/data",
      set,
    );
    expect(s3).toHaveBeenCalledWith({
      bucket: "demo-bucket",
      endpoint: "https://t3.storage.dev/some/path?token=x",
      region: "eu-west-1",
    });
    expect(local).not.toHaveBeenCalled();
    expect(chosen.log).toEqual({ storage: "s3", endpointOrigin: "https://t3.storage.dev" });
  });

  it("defaults the region to auto, and an unset endpoint to the SDK's own", () => {
    const { s3, set } = factories();
    const chosen = storageFrom({ storage: { bucket: "demo-bucket" } }, {}, "/data", set);
    expect(s3).toHaveBeenCalledWith({ bucket: "demo-bucket", endpoint: undefined, region: "auto" });
    expect(chosen.log).toEqual({ storage: "s3", endpointOrigin: null });
  });

  it("never reads the retired SHELF_S3_BUCKET or AWS_BUCKET (boot refuses them instead)", () => {
    const { s3, set } = factories();
    const env = { SHELF_S3_BUCKET: "old", AWS_BUCKET: "older" };
    expect(storageFrom({}, env, "/data", set).log).toEqual({ storage: "local" });
    expect(s3).not.toHaveBeenCalled();
  });

  it("uses the BUCKET_NAME that fly storage create injects, unless the file names a bucket", () => {
    const { s3, set } = factories();
    expect(storageFrom({}, { BUCKET_NAME: "from-fly" }, "/data", set).log.storage).toBe("s3");
    expect(s3).toHaveBeenLastCalledWith({
      bucket: "from-fly",
      endpoint: undefined,
      region: "auto",
    });
    storageFrom({ storage: { bucket: "own" } }, { BUCKET_NAME: "from-fly" }, "/data", set);
    expect(s3).toHaveBeenLastCalledWith({ bucket: "own", endpoint: undefined, region: "auto" });
  });

  it.each([{}, { BUCKET_NAME: "" }, { BUCKET_NAME: undefined }])(
    "falls back to the volume when no bucket is set and no kind is declared (%o)",
    (env) => {
      const { s3, local, set } = factories();
      const chosen = storageFrom({}, env, "/data", set);
      expect(local).toHaveBeenCalledWith("/data");
      expect(s3).not.toHaveBeenCalled();
      expect(chosen.log).toEqual({ storage: "local" });
    },
  );

  it("refuses storage.kind s3 without a bucket instead of writing to the volume", () => {
    const { s3, local, set } = factories();
    expect(() => storageFrom({ storage: { kind: "s3" } }, {}, "/data", set)).toThrow(
      "storage.kind s3 needs storage.bucket (or BUCKET_NAME)",
    );
    expect(local).not.toHaveBeenCalled();
    expect(s3).not.toHaveBeenCalled();
  });

  it("keeps the volume with storage.kind local, even when Fly injects a bucket", () => {
    const { s3, set } = factories();
    const file = { storage: { kind: "local" } };
    expect(storageFrom(file, { BUCKET_NAME: "from-fly" }, "/data", set).log.storage).toBe("local");
    expect(s3).not.toHaveBeenCalled();
  });

  it("refuses a storage kind the demo cannot open", () => {
    const { set } = factories();
    expect(() => storageFrom({ storage: { kind: "gcs" } }, {}, "/data", set)).toThrow(
      "storage.kind gcs is not supported",
    );
  });

  it("never reads or logs a credential, the bucket or a key", () => {
    const { s3, set } = factories();
    const chosen = storageFrom(
      { storage: { bucket: "secret-bucket-name" } },
      {
        AWS_ENDPOINT_URL_S3: "https://t3.storage.dev",
        AWS_ACCESS_KEY_ID: "tid_AKIAEXAMPLE",
        AWS_SECRET_ACCESS_KEY: "tsec_SUPERSECRET",
      },
      "/data",
      set,
    );
    expect(JSON.stringify(s3.mock.calls)).not.toMatch(/AKIAEXAMPLE|SUPERSECRET/u);
    expect(JSON.stringify(chosen.log)).not.toMatch(/secret-bucket-name|AKIAEXAMPLE|SUPERSECRET/u);
  });

  it("builds the real adapters by default", () => {
    expect(storageFrom({}, {}, "/tmp/never-created").storage.metadata.kind).toBe("local");
    expect(
      storageFrom(
        { storage: { bucket: "b" } },
        { AWS_ENDPOINT_URL_S3: "https://t3.storage.dev" },
        "/data",
      ).storage.metadata.kind,
    ).toBe("s3");
  });
});
