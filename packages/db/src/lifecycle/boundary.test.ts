/** What the shared lifecycle may import: it moves below core with the rest of persistence (#1242). */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sources = readdirSync(import.meta.dirname)
  .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
  .map((file) => ({ file, text: readFileSync(join(import.meta.dirname, file), "utf8") }));

/** The module names a source imports values from (`import type` is erased, so it does not count). */
function valueImports(text: string): string[] {
  const statements = text.matchAll(/^import (?!type )[^;]*? from "(?<from>[^"]+)";/gmu);
  return [...statements].map((match) => match.groups?.["from"] ?? "");
}

describe("the shared lifecycle", () => {
  it("has a dialect interface of types alone", () => {
    const dialect = sources.find(({ file }) => file === "dialect.ts");
    expect(valueImports(dialect?.text ?? "import missing")).toEqual([]);
  });

  it("reaches core's models only where a baseline's provenance is resolved", () => {
    const users = sources.filter(({ text }) => /@storyshelf\/core\/models/u.test(text));
    expect(users.map(({ file }) => file)).toEqual(["baseline-preparation.ts"]);
  });

  it("imports no driver and no dialect's folder", () => {
    const outside = sources
      .flatMap(({ text }) => valueImports(text))
      .filter((from) => !from.startsWith("./") && !from.startsWith("@storyshelf/core/"));
    expect(new Set(outside)).toEqual(new Set(["drizzle-orm"]));
  });
});
