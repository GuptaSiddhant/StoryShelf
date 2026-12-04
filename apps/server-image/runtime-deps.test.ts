import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "rolldown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import config from "./rolldown.config.ts";
import { type BareImports, bareImportsOf, packageNameOf } from "./runtime-deps.ts";

/**
 * Optional `try { require("x") } catch {}` loads that may appear in a bundle without being installed.
 * A name here is exempt from `dependencies` only for a load inside a `try` block: a static import or
 * an unguarded `require` of it still fails. Remove an entry once nothing loads it.
 */
const OPTIONAL_TRY_REQUIRES = new Set(["cardinal", "encoding"]);

const scratch = mkdtempSync(join(tmpdir(), "server-image-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("the image's runtime dependencies", () => {
  let imports: BareImports;
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8")) as {
    dependencies: Record<string, string>;
  };
  const declared = Object.keys(manifest.dependencies);

  beforeAll(async () => {
    // The same bundle the Dockerfile builds, into a scratch directory.
    const dir = join(scratch, "dist");
    const options = Array.isArray(config) ? config[0] : config;
    await build({ ...options, output: { ...options?.output, dir }, logLevel: "silent" });
    imports = bareImportsOf(dir);
  }, 60_000);

  it("declares every package the bundle still imports by bare name", () => {
    const missing = [
      ...[...imports.mandatory.keys()].filter((name) => !declared.includes(name)),
      ...[...imports.guarded.keys()].filter(
        (name) => !declared.includes(name) && !OPTIONAL_TRY_REQUIRES.has(name),
      ),
    ];
    // A bare import that is not a dependency cannot resolve in the image: it ships only `dependencies`.
    // Either add it to `apps/server-image/package.json#dependencies` (and keep it external in
    // rolldown.config.ts), or inline it by dropping it from EXTERNAL.
    expect(missing).toEqual([]);
  });

  it("declares nothing the bundle no longer imports", () => {
    const unused = declared.filter(
      (name) => !imports.mandatory.has(name) && !imports.guarded.has(name),
    );
    // A dependency nothing imports is image weight for nothing: move it to devDependencies or drop it.
    expect(unused).toEqual([]);
  });

  it("finds the loads it exists to guard, so a scanner regression cannot pass by finding nothing", () => {
    expect([...imports.mandatory.keys(), ...imports.guarded.keys()]).toEqual(
      expect.arrayContaining(["pino", "sharp", "axe-core"]),
    );
  });
});

let scanned = 0;
/** The package names `source` imports, as a set (order is not part of the contract). */
function scan(source: string, kind: keyof BareImports = "mandatory"): Set<string> {
  const dir = join(scratch, `scan-${(scanned += 1)}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "a.mjs"), source);
  return new Set(bareImportsOf(dir)[kind].keys());
}

describe("bareImportsOf", () => {
  it("reads static, dynamic, re-exported, required and resolved specifiers", () => {
    expect(
      scan(`import a from "one"; import "two/deep"; export * from "@s/three/x";
        export { b } from "four"; await import("five"); require("six");
        require.resolve("seven/axe.min.js");`),
    ).toEqual(new Set(["@s/three", "five", "four", "one", "seven", "six", "two"]));
  });

  it("follows createRequire, called or resolved, and import.meta.resolve", () => {
    expect(
      scan(`import { createRequire } from "node:module";
        const load = createRequire(import.meta.url);
        load("a"); load.resolve("b"); createRequire(import.meta.url)("c");
        createRequire(import.meta.url).resolve("d"); import.meta.resolve("e");`),
    ).toEqual(new Set(["a", "b", "c", "d", "e"]));
  });

  it("ignores built-ins, relative paths, comments, strings and computed specifiers", () => {
    expect(
      scan(`import fs from "node:fs"; import p from "path"; import "./x.js"; import("/abs");
        /* require("in-comment") */ const s = 'import x from "in-string"'; import(name); require(name);`),
    ).toEqual(new Set());
  });

  it("tells a load inside a try block from a mandatory one", () => {
    const source = `import "static-dep"; require("plain");
      try { require("optional"); require.resolve("also"); await import("lazy"); } catch { require("fallback"); }`;
    expect(scan(source, "guarded")).toEqual(new Set(["optional", "also", "lazy"]));
    expect(scan(source)).toEqual(new Set(["static-dep", "plain", "fallback"]));
  });

  it("does not count a try with no catch as a guard", () => {
    const source = `try { require("unhandled"); } finally { cleanup(); }`;
    expect(scan(source, "guarded")).toEqual(new Set());
    expect(scan(source)).toEqual(new Set(["unhandled"]));
  });

  it("reduces a specifier to its package", () => {
    expect(packageNameOf("pino/file")).toBe("pino");
    expect(packageNameOf("@img/sharp-linux-x64/lib")).toBe("@img/sharp-linux-x64");
    expect(packageNameOf("node:fs")).toBeUndefined();
    expect(packageNameOf("./local")).toBeUndefined();
  });
});
