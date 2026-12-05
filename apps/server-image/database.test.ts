import { describe, expect, it } from "vitest";
import { databaseCa, databaseFrom, unverifiedDatabaseTls } from "./database.ts";
import { BootRefusal, type ImageFile } from "./file.ts";
import { factories } from "./test-factories.ts";

const PG = "postgresql://u:pw-secret@h/db";
const PEM = "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n";

function unreadable(): string {
  throw new Error("ENOENT /secret/path");
}

describe("databaseFrom", () => {
  it("uses SQLite on the data directory with no kind and no DATABASE_URL", () => {
    const { set, as } = factories();
    expect(databaseFrom({}, {}, "/data", as).log).toEqual({ database: "sqlite" });
    expect(set.sqlite).toHaveBeenCalledWith("/data/shelf.db");
  });

  it("infers Postgres and MySQL from DATABASE_URL's scheme, with the pool size and CA", () => {
    const { set, as } = factories();
    databaseFrom({ database: { poolMax: 7, ca: PEM } }, { DATABASE_URL: PG }, "/data", as);
    databaseFrom({}, { DATABASE_URL: "mysql://u:p@h/db" }, "/data", as);
    expect(set.postgres).toHaveBeenCalledWith(PG, PEM, 7);
    expect(set.mysql).toHaveBeenCalledWith("mysql://u:p@h/db", undefined);
  });

  it("takes an explicit kind and checks DATABASE_URL against it, never echoing the URL", () => {
    const { set, as } = factories();
    databaseFrom({ database: { kind: "postgres" } }, { DATABASE_URL: PG }, "/d", as);
    expect(set.postgres).toHaveBeenCalledOnce();
    const cases: [ImageFile, Record<string, string>, RegExp][] = [
      [
        { database: { kind: "mysql" } },
        { DATABASE_URL: PG },
        /does not match database.kind mysql/u,
      ],
      [{ database: { kind: "postgres" } }, {}, /database.kind postgres needs DATABASE_URL/u],
      [{ database: { kind: "sqlite" } }, { DATABASE_URL: PG }, /does not use DATABASE_URL/u],
      [{}, { DATABASE_URL: "sqlite://pw-secret" }, /must start with/u],
    ];
    for (const [file, env, message] of cases) {
      expect(() => databaseFrom(file, env, "/d", as)).toThrow(message);
      expect(() => databaseFrom(file, env, "/d", as)).not.toThrow(/pw-secret/u);
    }
  });

  it("uses the RDS IAM preset with database.kind postgres-rds-iam, the region from AWS_REGION", () => {
    const { set, as } = factories();
    const database = {
      kind: "postgres-rds-iam",
      host: "h",
      user: "u",
      name: "n",
      port: 5433,
      poolMax: 4,
    } as const;
    expect(databaseFrom({ database }, { AWS_REGION: "eu-west-1" }, "/d", as).log).toEqual({
      database: "postgres-rds-iam",
    });
    expect(set.rdsIam).toHaveBeenCalledWith({
      host: "h",
      user: "u",
      database: "n",
      region: "eu-west-1",
      port: 5433,
      max: 4,
    });
    expect(set.sqlite).not.toHaveBeenCalled();
  });

  it("refuses an incomplete IAM login, DATABASE_URL beside it, and IAM keys on another kind", () => {
    const { as } = factories();
    const iam = { kind: "postgres-rds-iam", host: "h", user: "u", name: "n", region: "r" } as const;
    expect(() => databaseFrom({ database: { ...iam, host: undefined } }, {}, "/d", as)).toThrow(
      /needs database.host, database.user, database.name and database.region/u,
    );
    expect(() => databaseFrom({ database: iam }, { DATABASE_URL: PG }, "/d", as)).toThrow(
      BootRefusal,
    );
    expect(() => databaseFrom({ database: { host: "h" } }, {}, "/d", as)).toThrow(
      "database.host applies to database.kind postgres-rds-iam only",
    );
  });
});

describe("databaseCa", () => {
  it("is the PEM, or the file's text, and refuses both", () => {
    expect(databaseCa({})).toBeUndefined();
    expect(databaseCa({ database: { ca: PEM } })).toBe(PEM);
    expect(databaseCa({ database: { caFile: "/ca.pem" } }, () => PEM)).toBe(PEM);
    expect(() => databaseCa({ database: { ca: PEM, caFile: "/ca.pem" } })).toThrow(
      "Set only one of database.ca and database.caFile",
    );
  });

  it("refuses an unreadable or empty file without echoing the path or contents", () => {
    expect(() => databaseCa({ database: { caFile: "/secret/path" } }, unreadable)).toThrow(
      "database.caFile could not be read",
    );
    expect(() => databaseCa({ database: { caFile: "/secret/path" } }, () => "  ")).toThrow(
      "database.caFile is empty",
    );
  });
});

describe("unverifiedDatabaseTls", () => {
  it("warns for sslmode=require without a CA, and is quiet otherwise", () => {
    const require = { DATABASE_URL: `${PG}?sslmode=require` };
    expect(unverifiedDatabaseTls({}, require)).toBe(true);
    expect(unverifiedDatabaseTls({ database: { ca: PEM } }, require)).toBe(false);
    expect(unverifiedDatabaseTls({}, { DATABASE_URL: `${PG}?sslmode=verify-full` })).toBe(false);
    expect(unverifiedDatabaseTls({}, { DATABASE_URL: "mysql://h/db?sslmode=require" })).toBe(false);
    expect(unverifiedDatabaseTls({}, {})).toBe(false);
  });
});
