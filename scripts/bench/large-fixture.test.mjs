import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  symlinkSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  assertSafeOut,
  BASE,
  DEFAULT_OUT,
  root,
  componentName,
  DEFAULT_FILES,
  generateProject,
  hashProject,
  STORIES_PER_FILE,
} from "./large-fixture.mjs";

const dirs = [];
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), "bench-large-"));
  dirs.push(dir);
  return dir;
};
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const dataOf = (dir) => readFileSync(join(dir, "src/Orders.data.ts"), "utf8");
const countStories = (dir) =>
  readdirSync(join(dir, "src"))
    .filter((name) => name.endsWith(".stories.tsx"))
    .reduce(
      (sum, name) =>
        sum +
        (readFileSync(join(dir, "src", name), "utf8").match(/^export const /gmu) ?? []).length,
      0,
    );

describe("generateProject", () => {
  it("writes the expected stories: 35 files x 9 plus the fixture's hand-written ones", () => {
    const dir = scratch();
    assert.equal(generateProject(dir), DEFAULT_FILES * STORIES_PER_FILE);
    assert.equal(DEFAULT_FILES * STORIES_PER_FILE, 315);
    const handWritten = countStories(BASE);
    // The base fixture's hand-written files are copied whole (`.test()` entries are not exports).
    assert.equal(countStories(dir), 315 + handWritten);
    assert.equal(
      readdirSync(join(dir, "src")).filter((name) => /^[A-Z]\w+\.stories\.tsx$/u.test(name)).length,
      DEFAULT_FILES + 5,
    );
  });

  it("is deterministic: two runs give byte-identical files and one hash", () => {
    const [a, b] = [scratch(), scratch()];
    generateProject(a);
    generateProject(b);
    assert.equal(hashProject(a), hashProject(b));
    assert.equal(dataOf(a), dataOf(b));
    // #1050: each CSF chunk weighs about 160 KB.
    assert.ok(
      dataOf(a).length > 140_000 && dataOf(a).length < 190_000,
      "about 160 KB of data per file",
    );
  });

  it("gives every component its own dataset", () => {
    const dir = scratch();
    generateProject(dir, 3);
    const first = readFileSync(join(dir, "src/Orders.data.ts"), "utf8");
    const second = readFileSync(join(dir, "src/Invoices.data.ts"), "utf8");
    assert.notEqual(first.slice(first.indexOf("[")), second.slice(second.indexOf("[")));
  });
});

describe("hashProject", () => {
  it("changes the hash when a file or the file count changes", () => {
    const dir = scratch();
    generateProject(dir, 3);
    const before = hashProject(dir);
    writeFileSync(join(dir, "src/lib/ui.tsx"), "// edited\n");
    assert.notEqual(hashProject(dir), before);
    generateProject(dir, 3);
    assert.equal(hashProject(dir), before, "regenerating restores the hash");
    generateProject(dir, 4);
    assert.notEqual(hashProject(dir), before);
  });

  it("ignores the stamp, installs and builds", () => {
    const dir = scratch();
    generateProject(dir, 3);
    const before = hashProject(dir);
    writeFileSync(join(dir, ".bench-large-hash"), "x\n");
    mkdirSync(join(dir, "node_modules"));
    writeFileSync(join(dir, "node_modules/x.js"), "x");
    assert.equal(hashProject(dir), before);
  });
});

describe("componentName", () => {
  it("names 35 components distinctly and suffixes past the list", () => {
    const names = Array.from({ length: DEFAULT_FILES }, (_value, at) => componentName(at));
    assert.equal(new Set(names).size, DEFAULT_FILES);
    assert.equal(componentName(35), "Orders35");
  });
});

describe("assertSafeOut", () => {
  it("accepts a directory inside .tmp/", () => {
    assert.doesNotThrow(() => assertSafeOut(DEFAULT_OUT));
    assert.doesNotThrow(() => assertSafeOut(join(root, ".tmp/other/nested")));
  });

  it("refuses the repository root, the base fixture, .tmp itself and outside paths", () => {
    for (const out of [root, BASE, join(root, ".tmp"), join(root, ".tmp/.."), tmpdir()])
      assert.throws(() => assertSafeOut(out), /inside \.tmp/u);
  });

  it("refuses a symlink under .tmp/ that points outside it", () => {
    mkdirSync(join(root, ".tmp"), { recursive: true });
    const holder = mkdtempSync(join(root, ".tmp/safe-out-"));
    dirs.push(holder);
    symlinkSync(BASE, join(holder, "link"));
    assert.throws(() => assertSafeOut(join(holder, "link")), /inside \.tmp/u);
    assert.throws(() => assertSafeOut(join(holder, "link/not-yet")), /inside \.tmp/u);
    assert.doesNotThrow(() => assertSafeOut(join(holder, "fresh")));
  });

  it("refuses an output below a .tmp that is itself a symlink to the repository", () => {
    const repo = mkdtempSync(join(tmpdir(), "bench-large-repo-"));
    dirs.push(repo);
    symlinkSync(repo, join(repo, ".tmp"));
    assert.throws(
      () => assertSafeOut(join(repo, ".tmp/fixtures/storybook-10"), repo),
      /inside \.tmp/u,
    );
  });

  it("refuses an output below a .tmp that links to a directory inside the repository", () => {
    const repo = mkdtempSync(join(tmpdir(), "bench-large-repo-"));
    dirs.push(repo);
    mkdirSync(join(repo, "fixtures"));
    symlinkSync(join(repo, "fixtures"), join(repo, ".tmp"));
    assert.throws(() => assertSafeOut(join(repo, ".tmp/storybook-10"), repo), /inside \.tmp/u);
  });
});
