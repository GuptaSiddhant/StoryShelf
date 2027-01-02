/**
 * The `changes` job of `ci.yml` turns jobs on by matching changed paths against regexes. A folder
 * move leaves an alternative that matches nothing, and its job silently stops running. Each
 * alternative of the database filters must still match a tracked file.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const root = join(import.meta.dirname, "..");
const FILTERS = ["postgres", "mysql", "schema"];

/** An escape, a character class, one of `(`, `|`, `)`, or any other character. */
const TOKEN = /\\.|\[(?:\\.|[^\]])*\]|[^]/gu;

/** The branches of the group (or whole pattern) that starts at `tokens[at]`, and where it ends. */
function parse(tokens, at = 0) {
  const branches = [[]];
  let index = at;
  for (; index < tokens.length && tokens[index] !== ")"; index += 1) {
    if (tokens[index] === "|") {
      branches.push([]);
    } else if (tokens[index] === "(") {
      const group = parse(tokens, index + 1);
      branches.at(-1).push(group);
      index = group.end;
    } else {
      branches.at(-1).push(tokens[index]);
    }
  }
  return { branches, end: index };
}

const source = (branch) =>
  branch
    .map((part) =>
      typeof part === "string" ? part : `(${part.branches.map((b) => source(b)).join("|")})`,
    )
    .join("");

/** Every way through a group, each with the branches it took. */
function expand({ branches }) {
  return branches.flatMap((branch) => {
    let paths = [{ path: "", taken: [{ branch, name: source(branch) }] }];
    for (const part of branch) {
      const next = typeof part === "string" ? [{ path: part, taken: [] }] : expand(part);
      paths = paths.flatMap((head) =>
        next.map((tail) => ({
          path: head.path + tail.path,
          taken: [...head.taken, ...tail.taken],
        })),
      );
    }
    return paths;
  });
}

/** The alternatives of a `^…` pattern that no file matches, whichever way the other groups go. */
function deadAlternatives(pattern, files) {
  const alive = new Map();
  for (const { path, taken } of expand(parse(pattern.replace(/^\^/u, "").match(TOKEN)))) {
    const regex = new RegExp(`^${path}`, "u");
    const matches = files.some((file) => regex.test(file));
    for (const { branch, name } of taken) {
      alive.set(branch, { name, matches: matches || alive.get(branch)?.matches === true });
    }
  }
  return [...alive.values()].filter(({ matches }) => !matches).map(({ name }) => name);
}

function filterPattern(workflow, name) {
  const line = new RegExp(
    `grep -qE '(?<pattern>[^']+)' changed\\.txt; then ${name}=true`,
    "u",
  ).exec(workflow);
  assert.ok(line, `ci.yml has no path filter for "${name}"`);
  return line.groups.pattern;
}

describe("ci.yml path filters", () => {
  const workflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const files = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n");

  for (const name of FILTERS) {
    it(`every alternative of the ${name} filter matches a tracked file`, () => {
      assert.deepEqual(deadAlternatives(filterPattern(workflow, name), files), []);
    });
  }

  it("runs every real-database job for a change to the lifecycle the dialects share", () => {
    const shared = files.filter((file) => file.startsWith("packages/db/src/lifecycle/"));
    assert.notEqual(shared.length, 0);
    for (const name of ["postgres", "mysql"]) {
      const regex = new RegExp(filterPattern(workflow, name), "u");
      assert.deepEqual(
        shared.filter((file) => !regex.test(file)),
        [],
      );
    }
  });

  it("reports the alternatives whose folder is gone, and only those", () => {
    const tree = ["src/jobs/queue/a.ts", "src/jobs/a.ts", "src/models/job.ts"];
    assert.deepEqual(deadAlternatives("^(src/capture/queue/|src/models/job)", tree), [
      "src/capture/queue/",
    ]);
    assert.deepEqual(deadAlternatives("^(src/jobs/(queue|consumer)/)", tree), ["consumer"]);
    assert.deepEqual(
      deadAlternatives(String.raw`^src/(jobs|models)/([^/]*(a|job)\.ts|queue/)`, tree),
      [],
    );
  });
});
