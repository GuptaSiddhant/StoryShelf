import { describe, expect, it } from "vitest";
import { BootRefusal } from "./file.ts";
import { storageFrom } from "./storage.ts";
import { factories } from "./test-factories.ts";

const CONNECTION = "DefaultEndpointsProtocol=https;AccountKey=secret-key";

describe("storageFrom", () => {
  it("uses the data directory by default", () => {
    const { set, as } = factories();
    expect(storageFrom({}, {}, "/data", as).log).toEqual({ storage: "local" });
    expect(set.local).toHaveBeenCalledWith("/data");
  });

  it("uses S3 with storage.kind s3, logging only the endpoint origin", () => {
    const { set, as } = factories();
    const env = { AWS_ENDPOINT_URL_S3: "https://key:secret@s3.example.com/path", AWS_REGION: "eu" };
    const { log } = storageFrom({ storage: { kind: "s3", bucket: "b" } }, env, "/d", as);
    expect(log).toEqual({ storage: "s3", endpointOrigin: "https://s3.example.com" });
    expect(set.s3).toHaveBeenCalledWith({
      bucket: "b",
      endpoint: env.AWS_ENDPOINT_URL_S3,
      region: "eu",
    });
    expect(
      storageFrom({ storage: { kind: "s3", bucket: "b" } }, {}, "/d", as).log.endpointOrigin,
    ).toBeNull();
  });

  it("takes Fly's BUCKET_NAME as the S3 bucket when the file names none", () => {
    const { set, as } = factories();
    expect(storageFrom({}, { BUCKET_NAME: "tigris" }, "/d", as).log.storage).toBe("s3");
    storageFrom({ storage: { kind: "s3", bucket: "own" } }, { BUCKET_NAME: "tigris" }, "/d", as);
    expect(set.s3.mock.calls.map(([options]) => (options as { bucket: string }).bucket)).toEqual([
      "tigris",
      "own",
    ]);
    expect(() => storageFrom({ storage: { kind: "s3" } }, {}, "/d", as)).toThrow(
      "storage.kind s3 needs storage.bucket",
    );
  });

  it("uses GCS with the project when given", () => {
    const { set, as } = factories();
    storageFrom({ storage: { kind: "gcs", bucket: "g" } }, { GOOGLE_CLOUD_PROJECT: "p" }, "/d", as);
    expect(set.gcs).toHaveBeenCalledWith({ bucket: "g", projectId: "p" });
    expect(() => storageFrom({ storage: { kind: "gcs" } }, {}, "/d", as)).toThrow(BootRefusal);
  });

  it("uses Azure with the managed identity, or the connection string secret, never logging it", () => {
    const { set, as } = factories();
    const file = { storage: { kind: "azure", account: "acct", container: "c" } } as const;
    expect(storageFrom(file, { AZURE_CLIENT_ID: "id" }, "/d", as).log).toEqual({
      storage: "azure",
      auth: "managed-identity",
    });
    expect(set.azure).toHaveBeenCalledWith({
      container: "c",
      accountName: "acct",
      managedIdentityClientId: "id",
    });
    const withString = storageFrom(file, { SHELF_AZURE_CONNECTION_STRING: CONNECTION }, "/d", as);
    expect(JSON.stringify(withString.log)).not.toContain("secret-key");
    expect(() => storageFrom({ storage: { kind: "azure" } }, {}, "/d", as)).toThrow(
      "storage.kind azure needs storage.container",
    );
  });

  it("refuses a key or secret another kind would ignore", () => {
    const { as } = factories();
    expect(() => storageFrom({ storage: { bucket: "b" } }, {}, "/d", as)).toThrow(
      "storage.bucket applies to storage.kind s3 or gcs only",
    );
    expect(() =>
      storageFrom({ storage: { kind: "s3", bucket: "b", container: "c" } }, {}, "/d", as),
    ).toThrow("storage.container applies to storage.kind azure only");
    expect(() => storageFrom({}, { SHELF_AZURE_CONNECTION_STRING: CONNECTION }, "/d", as)).toThrow(
      "SHELF_AZURE_CONNECTION_STRING applies to storage.kind azure only",
    );
  });
});
