import { describe, expect, it } from "vitest";
import type { Answers } from "./answers.ts";
import { generateEnvExample, generateReadme } from "./env-files.ts";

function answers(overrides: Partial<Answers> = {}): Answers {
  return {
    name: "my-server",
    dir: "./my-server",
    database: "sqlite",
    storage: "local",
    auth: "password",
    docker: false,
    ...overrides,
  };
}

describe("generateEnvExample", () => {
  it("lists the two secrets of local accounts; the settings are in the config file", () => {
    const text = generateEnvExample(answers());
    expect(text).toContain("\nSHELF_SECRET=\n");
    expect(text).not.toContain("SHELF_PUBLIC_BASE_URL");
    expect(text).not.toContain("SHELF_DATA_DIR");
    expect(text).toContain("\nSHELF_ADMIN_PASSWORD=\n");
    expect(text).not.toContain("DATABASE_URL");
  });

  it("adds DATABASE_URL for a server database and drops the required block without sign-in", () => {
    expect(generateEnvExample(answers({ database: "postgres" }))).toContain(
      "\nDATABASE_URL=postgres://user:password@host:5432/dbname\n",
    );
    expect(generateEnvExample(answers({ database: "mysql" }))).toContain(
      "\nDATABASE_URL=mysql://user:password@host:3306/dbname\n",
    );
    const open = generateEnvExample(answers({ auth: "none" }));
    expect(open).not.toContain("# Required");
    expect(open).toContain("# PORT=3000");
  });
});

describe("generateReadme", () => {
  it("names the project, the variables, sign-in and the first-build card", () => {
    const text = generateReadme(answers());
    expect(text).toContain("# my-server");
    expect(text).toContain("`SHELF_ADMIN_PASSWORD`");
    expect(text).toContain("admin@example.com");
    expect(text).toContain("Get your first build");
  });

  it("skips the variables section when nothing is required", () => {
    expect(generateReadme(answers({ auth: "none" }))).not.toContain("Copy `.env.example`");
  });
});
