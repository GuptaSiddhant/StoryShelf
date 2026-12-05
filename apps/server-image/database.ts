/**
 * The image's database from the config file's `database` keys (ADR 0056, decision 5) and the
 * platform's `DATABASE_URL`, which carries the password. A refusal names the key or the variable,
 * never a value. Also the adapter constructors both this and `storage.ts` use.
 */
import type { DatabaseAdapter } from "@storyshelf/core/adapter/database";
import type { StorageAdapter } from "@storyshelf/core/adapter/storage";
import { createLocalStorage } from "@storyshelf/core/storage/local";
import { createMysqlDatabase } from "@storyshelf/db/mysql";
import { createPostgresDatabase } from "@storyshelf/db/postgres";
import { createRdsIamDatabase, type RdsIamDatabaseOptions } from "@storyshelf/db/postgres/rds-iam";
import { createSqliteDatabase } from "@storyshelf/db/sqlite";
import { createAzureStorage, type AzureStorageOptions } from "@storyshelf/storage/azure";
import { createGcsStorage, type GcsStorageOptions } from "@storyshelf/storage/gcs";
import { createS3Storage, type S3StorageOptions } from "@storyshelf/storage/s3";
import { readFileSync } from "node:fs";
import { BootRefusal, nonEmpty, type DatabaseFile, type Env, type ImageFile } from "./file.ts";

/** The adapter constructors, replaceable so a test can see what they were given. */
export interface Factories {
  sqlite(path: string): DatabaseAdapter;
  postgres(url: string, ca?: string, max?: number): DatabaseAdapter;
  rdsIam(options: RdsIamDatabaseOptions): DatabaseAdapter;
  mysql(url: string, ca?: string): DatabaseAdapter;
  s3(options: S3StorageOptions): StorageAdapter;
  gcs(options: GcsStorageOptions): StorageAdapter;
  azure(options: AzureStorageOptions): StorageAdapter;
  local(dataDir: string): StorageAdapter;
}

export const DEFAULT_FACTORIES: Factories = {
  sqlite: createSqliteDatabase,
  postgres: (url, ca, max) =>
    createPostgresDatabase({ url, max, ...(ca === undefined ? {} : { ssl: { ca } }) }),
  rdsIam: createRdsIamDatabase,
  mysql: (url, ca) => createMysqlDatabase({ url, ...(ca === undefined ? {} : { ssl: { ca } }) }),
  s3: createS3Storage,
  gcs: createGcsStorage,
  azure: createAzureStorage,
  local: createLocalStorage,
};

/** Reads a file's text; a test passes its own. */
export type ReadFile = (path: string) => string;

const readText: ReadFile = (path) => readFileSync(path, "utf8");

/** The CA that signs the database's certificate: `database.ca` (PEM) or `database.caFile` (a path). */
export function databaseCa(file: ImageFile, readFile: ReadFile = readText): string | undefined {
  const { ca, caFile } = file.database ?? {};
  if (ca !== undefined && caFile !== undefined) {
    throw new BootRefusal("Set only one of database.ca and database.caFile");
  }
  return caFile === undefined ? ca : readCaFile(caFile, readFile);
}

/** The PEM in `path`; an error says what failed, never the path or the contents. */
function readCaFile(path: string, readFile: ReadFile): string {
  let text: string;
  try {
    text = readFile(path);
  } catch {
    throw new BootRefusal("database.caFile could not be read");
  }
  if (text.trim() === "") throw new BootRefusal("database.caFile is empty");
  return text;
}

const POSTGRES_URL = /^postgres(?:ql)?:\/\//u;

/** True when a Postgres URL asks for TLS without verifying the certificate and no CA is set. */
export function unverifiedDatabaseTls(file: ImageFile, env: Env): boolean {
  const url = nonEmpty(env["DATABASE_URL"]);
  if (url === undefined || !POSTGRES_URL.test(url)) return false;
  const { ca, caFile } = file.database ?? {};
  return /[?&]sslmode=(?:require|prefer|allow)(?:&|#|$)/u.test(url) && ca === undefined && !caFile;
}

/** The RDS IAM login's keys; they apply to `postgres-rds-iam` only. */
const IAM_KEYS = ["host", "user", "name", "region", "port"] as const;

/** The database kind: `database.kind`, else what `DATABASE_URL`'s scheme says, else SQLite. */
function databaseKind(database: DatabaseFile, url: string | undefined): DatabaseFile["kind"] {
  if (database.kind !== undefined) return database.kind;
  if (url === undefined) return "sqlite";
  if (POSTGRES_URL.test(url)) return "postgres";
  if (url.startsWith("mysql://")) return "mysql";
  // The scheme only: a URL carries the password.
  throw new BootRefusal("DATABASE_URL must start with postgres://, postgresql:// or mysql://");
}

/** Refuses an RDS IAM key on another kind: it would be ignored. */
function assertIamKeys(kind: DatabaseFile["kind"], database: DatabaseFile): void {
  const stray = IAM_KEYS.find((key) => database[key] !== undefined);
  if (kind !== "postgres-rds-iam" && stray !== undefined) {
    throw new BootRefusal(`database.${stray} applies to database.kind postgres-rds-iam only`);
  }
}

/** What the database kind needs from `DATABASE_URL`: none for SQLite and IAM, a matching one otherwise. */
function assertDatabaseUrl(kind: DatabaseFile["kind"], url: string | undefined): void {
  const urlKind = kind === "postgres" || kind === "mysql";
  if (!urlKind && url !== undefined) {
    throw new BootRefusal(`database.kind ${kind ?? ""} does not use DATABASE_URL: unset it`);
  }
  if (urlKind && url === undefined) {
    throw new BootRefusal(`database.kind ${kind} needs DATABASE_URL`);
  }
  const scheme = kind === "postgres" ? POSTGRES_URL : /^mysql:\/\//u;
  if (url !== undefined && !scheme.test(url)) {
    throw new BootRefusal(`DATABASE_URL does not match database.kind ${kind ?? ""}`);
  }
}

/** The IAM login the file describes; `region` may come from `AWS_REGION`. */
function rdsIamOptions(file: ImageFile, env: Env): RdsIamDatabaseOptions {
  const { host, user, name, port, region = nonEmpty(env["AWS_REGION"]) } = file.database ?? {};
  if (host === undefined || user === undefined || name === undefined || region === undefined) {
    throw new BootRefusal(
      "database.kind postgres-rds-iam needs database.host, database.user, database.name and database.region (or AWS_REGION)",
    );
  }
  // The server certificate is always verified: the bundled RDS roots, or `database.ca` when set.
  const ca = databaseCa(file);
  return {
    host,
    user,
    database: name,
    region,
    ...(port === undefined ? {} : { port }),
    ...(ca === undefined ? {} : { ca }),
  };
}

/** The opened database and the kind the boot log names (never the URL). */
export interface DatabaseChoice {
  database: DatabaseAdapter;
  log: { database: string };
}

/** The RDS IAM database, with the pool size when set. */
function rdsIamFrom(file: ImageFile, env: Env, factories: Factories): DatabaseChoice {
  const options = rdsIamOptions(file, env);
  const max = file.database?.poolMax;
  const database = factories.rdsIam(max === undefined ? options : { ...options, max });
  return { database, log: { database: "postgres-rds-iam" } };
}

/** Postgres or MySQL at `url`, with the CA (and Postgres's pool size) from the file. */
function urlDatabase(file: ImageFile, url: string, factories: Factories): DatabaseChoice {
  const ca = databaseCa(file);
  return POSTGRES_URL.test(url)
    ? {
        database: factories.postgres(url, ca, file.database?.poolMax),
        log: { database: "postgres" },
      }
    : { database: factories.mysql(url, ca), log: { database: "mysql" } };
}

/** The database the file and `DATABASE_URL` name; SQLite on the data directory by default. */
export function databaseFrom(
  file: ImageFile,
  env: Env,
  dataDir: string,
  factories: Factories = DEFAULT_FACTORIES,
): DatabaseChoice {
  const database = file.database ?? {};
  const url = nonEmpty(env["DATABASE_URL"]);
  const kind = databaseKind(database, url);
  assertIamKeys(kind, database);
  assertDatabaseUrl(kind, url);
  if (kind === "postgres-rds-iam") return rdsIamFrom(file, env, factories);
  if (url === undefined) {
    return { database: factories.sqlite(`${dataDir}/shelf.db`), log: { database: "sqlite" } };
  }
  return urlDatabase(file, url, factories);
}
