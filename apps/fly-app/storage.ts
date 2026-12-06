/** Which object storage the Fly demo uses, chosen from its config file and the platform's values. */
import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
import { createLocalStorage } from "@storyshelf/core/storage/local";
import { redactUrlForLog } from "@storyshelf/core/utils";
import { createS3Storage, type S3StorageOptions } from "@storyshelf/storage/s3";
import type { DemoFile } from "./file-settings.ts";

/** What the boot log says about the storage in use: never a bucket, a key or a credential. */
export type StorageLog = { storage: "local" } | { storage: "s3"; endpointOrigin: string | null };

/** The adapter constructors, replaceable so a test can see what they were given. */
export interface StorageFactories {
  s3(options: S3StorageOptions): StorageAdapter;
  local(dataDir: string): StorageAdapter;
}

/** An environment value, or undefined when it is unset or empty. */
function nonEmpty(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

const DEFAULT_FACTORIES: StorageFactories = { s3: createS3Storage, local: createLocalStorage };

/**
 * S3-compatible storage (Tigris on Fly) with the bucket `storage.bucket` names, else the
 * `BUCKET_NAME` that `fly storage create` injects; else the volume under `dataDir`. With
 * `storage.kind` `s3` a bucket is required: the demo refuses to start rather than write to the
 * volume while its objects are in the bucket (#1088). `storage.kind` `local` keeps the volume even
 * when Fly injects a bucket. The endpoint is `AWS_ENDPOINT_URL_S3` and the region `AWS_REGION`
 * (Tigris answers to `auto`). Credentials are never read here: the SDK's default chain takes
 * `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` from the environment.
 */
export function storageFrom(
  file: DemoFile,
  env: Readonly<Record<string, string | undefined>>,
  dataDir: string,
  factories: StorageFactories = DEFAULT_FACTORIES,
): { storage: StorageAdapter; log: StorageLog } {
  const kind = file.storage?.kind;
  const bucket =
    kind === "local" ? undefined : (file.storage?.bucket ?? nonEmpty(env["BUCKET_NAME"]));
  if (kind !== undefined && kind !== "s3" && kind !== "local") {
    throw new Error(
      `The Fly demo stores objects on S3 or the volume; storage.kind ${kind} is not supported`,
    );
  }
  if (bucket === undefined) {
    if (kind === "s3") throw new Error("storage.kind s3 needs storage.bucket (or BUCKET_NAME)");
    return { storage: factories.local(dataDir), log: { storage: "local" } };
  }
  const endpoint = nonEmpty(env["AWS_ENDPOINT_URL_S3"]);
  return {
    storage: factories.s3({ bucket, endpoint, region: nonEmpty(env["AWS_REGION"]) ?? "auto" }),
    log: { storage: "s3", endpointOrigin: endpoint ? redactUrlForLog(endpoint) : null },
  };
}
