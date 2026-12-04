/**
 * The database and the object store. Their `kind` picks a fixed entry of `kinds.ts`; today the
 * environment selects it implicitly (`DATABASE_URL`'s scheme, which bucket variable is set).
 */
import { z } from "zod";
import { port, positiveInt, text } from "./schemas.ts";
import type { ServerSetting } from "./types.ts";

export const DATABASE_ROWS = [
  {
    key: "database.kind",
    schema: z.enum(["sqlite", "postgres", "mysql", "postgres-rds-iam"]),
    default: "sqlite",
    description:
      "Which database: SQLite on the data directory (default), Postgres or MySQL at `DATABASE_URL`, or Postgres with RDS IAM login. The environment picks it from `DATABASE_URL`'s scheme or the `SHELF_DATABASE_IAM_*` variables.",
    example: "postgres",
    secret: false,
    env: [],
  },
  {
    key: "database.poolMax",
    schema: positiveInt,
    description: "Most connections in the Postgres pool.",
    example: 10,
    secret: false,
    env: ["SHELF_DATABASE_POOL_MAX"],
  },
  {
    key: "database.ca",
    schema: text,
    description:
      "PEM of the CA that signs the database's certificate. Set this or `database.caFile`, not both.",
    example: "-----BEGIN CERTIFICATE-----\n…\n-----END CERTIFICATE-----",
    secret: false,
    env: ["SHELF_DATABASE_CA"],
  },
  {
    key: "database.caFile",
    schema: text,
    description: "Path of a PEM file with the CA that signs the database's certificate.",
    example: "/etc/ssl/rds-global-bundle.pem",
    secret: false,
    env: ["SHELF_DATABASE_CA_FILE"],
  },
  {
    key: "database.host",
    schema: text,
    description: "RDS IAM login: the database host.",
    example: "shelf.cluster-abc.eu-west-1.rds.amazonaws.com",
    secret: false,
    env: ["SHELF_DATABASE_IAM_HOST"],
  },
  {
    key: "database.user",
    schema: text,
    description: "RDS IAM login: the database user.",
    example: "shelf",
    secret: false,
    env: ["SHELF_DATABASE_IAM_USER"],
  },
  {
    key: "database.name",
    schema: text,
    description: "RDS IAM login: the database name.",
    example: "shelf",
    secret: false,
    env: ["SHELF_DATABASE_IAM_NAME"],
  },
  {
    key: "database.region",
    schema: text,
    description: "RDS IAM login: the AWS region (else `AWS_REGION`).",
    example: "eu-west-1",
    secret: false,
    env: ["SHELF_DATABASE_IAM_REGION"],
  },
  {
    key: "database.port",
    schema: port,
    default: 5432,
    description: "RDS IAM login: the database port.",
    example: 5432,
    secret: false,
    env: ["SHELF_DATABASE_IAM_PORT"],
  },
] as const satisfies readonly ServerSetting[];

export const STORAGE_ROWS = [
  {
    key: "storage.kind",
    schema: z.enum(["local", "s3", "gcs", "azure"]),
    default: "local",
    description:
      "Which object store: the data directory (default), S3-compatible, Google Cloud Storage or Azure Blob. The environment picks it from the bucket variable that is set.",
    example: "s3",
    secret: false,
    env: [],
  },
  {
    key: "storage.bucket",
    schema: text,
    description:
      "The S3 or GCS bucket. Credentials come from the cloud SDK's own chain (`AWS_*`, Application Default Credentials).",
    example: "acme-shelf",
    secret: false,
    env: ["SHELF_S3_BUCKET", "SHELF_GCS_BUCKET"],
  },
  {
    key: "storage.account",
    schema: text,
    description:
      "Azure Blob: the storage account, signed in with the host's managed identity (`AZURE_CLIENT_ID` picks a user-assigned one).",
    example: "acmeshelf",
    secret: false,
    env: ["SHELF_AZURE_ACCOUNT"],
  },
  {
    key: "storage.container",
    schema: text,
    description: "Azure Blob: the container; required with Azure.",
    example: "storyshelf",
    secret: false,
    env: ["SHELF_AZURE_CONTAINER"],
  },
  {
    key: "storage.connectionString",
    schema: text,
    description: "Azure Blob: a connection string, used instead of a managed identity.",
    example: "<connection string>",
    secret: true,
    env: ["SHELF_AZURE_CONNECTION_STRING"],
  },
] as const satisfies readonly ServerSetting[];
