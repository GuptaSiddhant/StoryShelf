import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
/**
 * The image's object store from the config file's `storage` keys (ADR 0056, decision 5), plus the
 * platform's values (`BUCKET_NAME` from Fly's Tigris, the cloud SDK chains) and the one storage
 * secret, `SHELF_AZURE_CONNECTION_STRING`. A refusal names the key or the variable, never a value.
 */
import { envNameOf } from "@storyshelf/core/config";
import { redactUrlForLog } from "@storyshelf/core/utils";
import { DEFAULT_FACTORIES, type Factories } from "./database.ts";
import { BootRefusal, nonEmpty, type Env, type ImageFile } from "./file.ts";

/** Which storage the image chose, and what it may log (never a key, a SAS token or a connection string). */
export interface StorageChoice {
  storage: StorageAdapter;
  log: {
    storage: "local" | "s3" | "gcs" | "azure";
    endpointOrigin?: string | null;
    auth?: "managed-identity" | "connection-string";
  };
}

/** The keys each storage kind takes; another kind's key would be ignored, so it refuses. */
const STORAGE_KEYS = { bucket: ["s3", "gcs"], account: ["azure"], container: ["azure"] } as const;

/** The storage kind: `storage.kind`, else S3 when Fly's `BUCKET_NAME` is set, else the data volume. */
function storageKind(file: ImageFile, env: Env): NonNullable<ImageFile["storage"]>["kind"] {
  const storage = file.storage ?? {};
  const kind = storage.kind ?? (nonEmpty(env["BUCKET_NAME"]) === undefined ? "local" : "s3");
  for (const [key, kinds] of Object.entries(STORAGE_KEYS)) {
    if (storage[key as keyof typeof STORAGE_KEYS] !== undefined && !kinds.some((k) => k === kind)) {
      throw new BootRefusal(`storage.${key} applies to storage.kind ${kinds.join(" or ")} only`);
    }
  }
  const connection = envNameOf("storage.connectionString");
  if (kind !== "azure" && nonEmpty(env[connection]) !== undefined) {
    throw new BootRefusal(`${connection} applies to storage.kind azure only`);
  }
  return kind;
}

/** Azure Blob: a connection string when given (other hosts), else the host's managed identity. */
function azureFrom(file: ImageFile, env: Env, factories: Factories): StorageChoice {
  const { container, account: accountName } = file.storage ?? {};
  const connectionString = nonEmpty(env[envNameOf("storage.connectionString")]);
  if (container === undefined) {
    throw new BootRefusal("storage.kind azure needs storage.container");
  }
  if (connectionString !== undefined) {
    return {
      storage: factories.azure({ container, connectionString }),
      log: { storage: "azure", auth: "connection-string" },
    };
  }
  const managedIdentityClientId = nonEmpty(env["AZURE_CLIENT_ID"]);
  return {
    storage: factories.azure({
      container,
      accountName,
      ...(managedIdentityClientId === undefined ? {} : { managedIdentityClientId }),
    }),
    log: { storage: "azure", auth: "managed-identity" },
  };
}

/** S3-compatible storage: `storage.bucket`, else Fly's `BUCKET_NAME`; the endpoint and region from the SDK's variables. */
function s3From(file: ImageFile, env: Env, factories: Factories): StorageChoice {
  const bucket = file.storage?.bucket ?? nonEmpty(env["BUCKET_NAME"]);
  if (bucket === undefined) throw new BootRefusal("storage.kind s3 needs storage.bucket");
  const endpoint = nonEmpty(env["AWS_ENDPOINT_URL_S3"]);
  return {
    storage: factories.s3({ bucket, endpoint, region: nonEmpty(env["AWS_REGION"]) ?? "auto" }),
    log: { storage: "s3", endpointOrigin: endpoint ? redactUrlForLog(endpoint) : null },
  };
}

/** Google Cloud Storage; the project is optional (Application Default Credentials know it). */
function gcsFrom(file: ImageFile, env: Env, factories: Factories): StorageChoice {
  const bucket = file.storage?.bucket;
  if (bucket === undefined) throw new BootRefusal("storage.kind gcs needs storage.bucket");
  const projectId = nonEmpty(env["GOOGLE_CLOUD_PROJECT"]);
  return {
    storage: factories.gcs({ bucket, ...(projectId === undefined ? {} : { projectId }) }),
    log: { storage: "gcs" },
  };
}

/** The object store `storage.kind` names (the data volume by default); credentials come from each SDK's chain. */
export function storageFrom(
  file: ImageFile,
  env: Env,
  dataDir: string,
  factories: Factories = DEFAULT_FACTORIES,
): StorageChoice {
  const kind = storageKind(file, env);
  if (kind === "s3") return s3From(file, env, factories);
  if (kind === "gcs") return gcsFrom(file, env, factories);
  if (kind === "azure") return azureFrom(file, env, factories);
  return { storage: factories.local(dataDir), log: { storage: "local" } };
}
