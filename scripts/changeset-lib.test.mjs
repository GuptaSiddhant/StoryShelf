import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PLACEHOLDER_BODY,
  bumpVersion,
  changesetName,
  checkChangeset,
  checkSchemaBreak,
  checkSchemaLine,
  databaseBlock,
  isSchemaFile,
  highestBump,
  malformedChangesets,
  manifestPublished,
  mergeChangelog,
  parseChangeset,
  releaseBranchVersion,
  releaseProblems,
  renderChangeset,
  renderEntries,
  unknownReleases,
} from "./changeset-lib.mjs";

const CHANGELOG = `# Changelog

Intro.

## Unreleased

**Added: first.** One.

**Fixed: second.** Two.

## 0.8.0 — Older (2026-11-02)

**Fixed: old.** Old.

## 0.7.0 — Oldest (2026-10-25)

**Added: oldest.** Oldest.
`;

describe("parseChangeset", () => {
  it("reads packages, bumps and the body", () => {
    const parsed = parseChangeset(
      "---\n\"@storyshelf/core\": minor\n'storyshelf': patch\n---\n\n**Fixed: x.** Y.\n",
      "a.md",
    );
    assert.deepEqual(parsed, {
      file: "a.md",
      releases: [
        { name: "@storyshelf/core", bump: "minor" },
        { name: "storyshelf", bump: "patch" },
      ],
      body: "**Fixed: x.** Y.",
    });
  });

  it("accepts an empty changeset", () => {
    assert.deepEqual(parseChangeset("---\n---\n", "e.md").releases, []);
  });

  it("refuses a file without front matter or with an unknown bump", () => {
    assert.throws(() => parseChangeset("just text", "x.md"), /front matter/u);
    assert.throws(() => parseChangeset('---\n"a": huge\n---\nbody', "x.md"), /cannot read/u);
  });
});

const make = (file, bump, body) => ({ file, releases: [{ name: "p", bump }], body });

describe("renderEntries", () => {
  it("groups by kind, orders by the largest bump then file name, and drops empty bodies", () => {
    assert.deepEqual(
      renderEntries([
        make("b.md", "patch", "Fixed: B"),
        make("a.md", "patch", "Fixed: A"),
        make("c.md", "major", "Fixed: C"),
        make("d.md", "minor", ""),
        make("e.md", "minor", "Added: E"),
      ]),
      ["### Added\n\n- E", "### Fixed\n\n- C\n- A\n- B", "### Database\n\nNo schema changes."],
    );
  });

  it("ends with a Database block built from the Schema: lines", () => {
    const blocks = renderEntries([
      make("a.md", "minor", "Added: A\n\nSchema: new table `x` (expand)"),
    ]);
    assert.equal(blocks.at(-1), "### Database\n\n- new table `x` (expand) (p)");
  });
});

describe("mergeChangelog", () => {
  it("releases the Unreleased prose and the entries under a new section above the older ones", () => {
    const merged = mergeChangelog(CHANGELOG, {
      version: "0.9.0",
      date: "2026-11-10",
      entries: ["**Changed: new.** New."],
    });
    assert.ok(!merged.includes("## Unreleased"));
    const at = (text) => merged.indexOf(text);
    assert.ok(at("## 0.9.0 (2026-11-10)") > at("Intro."));
    assert.ok(at("## 0.9.0 (2026-11-10)") < at("## 0.8.0"));
    assert.ok(at("**Added: first.**") < at("**Fixed: second.**"));
    assert.ok(at("**Fixed: second.**") < at("**Changed: new.**"));
    assert.ok(at("**Changed: new.**") < at("## 0.8.0"));
    assert.ok(merged.includes("**Fixed: old.** Old."));
  });

  it("extends a section already written for the version instead of duplicating it", () => {
    const merged = mergeChangelog(CHANGELOG, {
      version: "0.8.0",
      date: "2026-11-10",
      entries: ["**Fixed: new.** New."],
    });
    assert.equal(merged.match(/^## 0\.8\.0/gmu).length, 1);
    const at = (text) => merged.indexOf(text);
    assert.ok(at("## 0.8.0 — Older (2026-11-02)") < at("**Added: first.**"));
    assert.ok(at("**Fixed: new.**") < at("**Fixed: old.**"));
    assert.ok(at("**Fixed: old.**") < at("## 0.7.0"));
  });

  it("works without an Unreleased section and leaves a changelog alone when there is nothing to add", () => {
    const plain = CHANGELOG.replace(/## Unreleased[\s\S]*?(?=## 0\.8\.0)/u, "");
    assert.equal(mergeChangelog(plain, { version: "0.9.0", date: "d", entries: [] }), plain);
    const merged = mergeChangelog(plain, { version: "0.9.0", date: "d", entries: ["E"] });
    assert.ok(merged.indexOf("## 0.9.0 (d)") < merged.indexOf("## 0.8.0"));
  });

  it("drops an empty Unreleased heading even when the release has nothing to render", () => {
    const empty =
      "# Changelog\n\n## Unreleased\n\n## 0.8.0 — Older (2026-11-02)\n\n**Fixed: old.** Old.\n";
    const merged = mergeChangelog(empty, { version: "0.9.0", date: "d", entries: [] });
    assert.ok(!merged.includes("## Unreleased"));
    assert.ok(merged.includes("## 0.8.0"));
    assert.ok(!merged.includes("## 0.9.0"));
  });

  it("appends the first section to a changelog that has none", () => {
    const merged = mergeChangelog("# Changelog\n", { version: "0.1.0", date: "d", entries: ["E"] });
    assert.equal(merged, "# Changelog\n\n## 0.1.0 (d)\n\nE\n");
  });
});

const check = (changed, extra = {}) =>
  checkChangeset({ changed, added: [], labels: [], isPublished: () => true, ...extra });

describe("checkChangeset", () => {
  it("passes a PR that changes no shipped source", () => {
    assert.equal(check(["docs/a.md", "scripts/x.mjs", "apps/website/a.md"]).ok, true);
    assert.equal(
      check([
        "packages/core/src/a.test.ts",
        "packages/core/src/a.integration.test.ts",
        "packages/db/src/sqlite/test-helpers/x.ts",
      ]).ok,
      true,
    );
  });

  it("fails a PR that changes a package's source or a published manifest without a changeset", () => {
    assert.equal(check(["packages/core/src/a.ts"]).ok, false);
    assert.equal(check(["packages/core/package.json"]).ok, false);
    assert.match(check(["packages/core/src/a.ts"]).reason, /without a changeset/u);
  });

  it("treats core's published test-helpers as shipped, and other packages' as not", () => {
    assert.equal(check(["packages/core/src/test-helpers/queue-contract.ts"]).ok, false);
    assert.equal(check(["packages/db/src/sqlite/test-helpers/x.ts"]).ok, true);
    assert.equal(check(["packages/core/src/test-helpers/queue-contract.test.ts"]).ok, true);
  });

  it("ignores a private manifest", () => {
    assert.equal(check(["packages/x/package.json"], { isPublished: () => false }).ok, true);
  });

  it("passes with a changeset (not the README) or the no-release label", () => {
    const src = ["packages/core/src/a.ts"];
    assert.equal(check(src, { added: [".changeset/brave-owls.md"] }).ok, true);
    assert.equal(check(src, { added: [".changeset/README.md"] }).ok, false);
    assert.equal(check(src, { labels: ["no-release"] }).ok, true);
  });
});

describe("manifestPublished", () => {
  const published = '{"name":"@storyshelf/x"}';
  const priv = '{"name":"@storyshelf/x","private":true}';

  it("counts a package published on either side of the change", () => {
    assert.equal(manifestPublished(published, published), true);
    assert.equal(manifestPublished(priv, published), true, "made private: it stops shipping");
    assert.equal(manifestPublished(null, published), true, "deleted: it stops shipping");
    assert.equal(manifestPublished(published, null), true, "new: it starts shipping");
  });

  it("ignores a package that was private throughout, or unreadable", () => {
    assert.equal(manifestPublished(priv, priv), false);
    assert.equal(manifestPublished(null, null), false);
    assert.equal(manifestPublished("{not json", null), false);
  });
});

describe("malformedChangesets", () => {
  const files = {
    ".changeset/good.md": '---\n"@storyshelf/core": patch\n---\n\nFixed: x.\n\nY.\n',
    ".changeset/prose.md": '---\n"@storyshelf/core": patch\n---\n\n**Fixed: x.** Y.\n',
    ".changeset/long.md": `---\n"@storyshelf/core": patch\n---\n\nFixed: ${"x".repeat(101)}\n`,
    ".changeset/bad.md": "no front matter here\n",
    ".changeset/odd.md": '---\n"@storyshelf/core": huge\n---\n\nBody.\n',
    ".changeset/major.md": '---\n"@storyshelf/core": major\n---\n\nBreaking: x.\n',
    ".changeset/empty.md": "---\n---\n",
  };
  const read = (path) => files[path];

  it("reports each added changeset the parser rejects", () => {
    const problems = malformedChangesets(
      [".changeset/good.md", ".changeset/bad.md", ".changeset/odd.md"],
      read,
    );
    assert.equal(problems.length, 2);
    assert.match(problems[0], /bad\.md: a changeset starts with a --- front matter block/u);
    assert.match(problems[1], /odd\.md: cannot read/u);
  });

  it("refuses a major changeset until the owner approves v1", () => {
    const problems = malformedChangesets([".changeset/major.md"], read);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /major\.md: no major bump before 1\.0/u);
  });

  it("wants a one-line `<Kind>: <summary>` of at most 100 characters first", () => {
    const [prose, long] = malformedChangesets([".changeset/prose.md", ".changeset/long.md"], read);
    assert.match(prose ?? "", /prose\.md: start with one line "<Kind>: <summary>"/u);
    assert.match(long ?? "", /long\.md: the summary is 101 characters; keep it to 100/u);
    assert.deepEqual(malformedChangesets([".changeset/empty.md"], read), []);
  });

  it("looks only at changeset files, not the README or other paths", () => {
    assert.deepEqual(malformedChangesets([".changeset/README.md", "docs/x.md"], read), []);
    assert.deepEqual(malformedChangesets([".changeset/good.md"], read), []);
  });
});

const changesetOf = (file, ...releases) => ({
  file,
  releases: releases.map(([name, bump]) => ({ name, bump })),
  body: "",
});

describe("highestBump and bumpVersion", () => {
  it("takes the largest bump of any changeset", () => {
    const patch = changesetOf("a.md", ["@storyshelf/app", "patch"]);
    const minor = changesetOf("b.md", ["@storyshelf/core", "minor"], ["@storyshelf/app", "patch"]);
    const major = changesetOf("c.md", ["@storyshelf/cli", "major"]);
    assert.equal(highestBump([patch]), "patch");
    assert.equal(highestBump([patch, minor]), "minor");
    assert.equal(highestBump([minor, major, patch]), "major");
  });

  it("applies a bump like semver, zeroing what is below it", () => {
    assert.equal(bumpVersion("0.8.0", "minor"), "0.9.0");
    assert.equal(bumpVersion("0.8.3", "minor"), "0.9.0");
    assert.equal(bumpVersion("0.8.3", "patch"), "0.8.4");
    assert.equal(bumpVersion("1.9.12", "minor"), "1.10.0");
    assert.equal(bumpVersion("1.9.12", "major"), "2.0.0");
  });

  it("refuses to cross 1.0 until the owner approves v1", () => {
    assert.throws(() => bumpVersion("0.8.3", "major"), /no major bump before 1\.0/u);
  });

  it("refuses a version or a bump it cannot apply", () => {
    assert.throws(() => bumpVersion("0.9.0-next-abc1234", "patch"), /major\.minor\.patch/u);
    assert.throws(() => bumpVersion("0.8", "patch"), /major\.minor\.patch/u);
    assert.throws(() => bumpVersion("0.8.0", "huge"), /huge/u);
  });
});

describe("unknownReleases", () => {
  const known = ["@storyshelf/core", "storyshelf"];

  it("is empty when every released package is published here", () => {
    assert.deepEqual(
      unknownReleases([changesetOf("a.md", ["@storyshelf/core", "minor"])], known),
      [],
    );
  });

  it("names each unknown package with its file and the known ones", () => {
    const problems = unknownReleases(
      [changesetOf("a.md", ["@storyshelf/nope", "patch"], ["storyshelf", "patch"])],
      known,
    );
    assert.equal(problems.length, 1);
    assert.match(
      problems[0],
      /a\.md: unknown package "@storyshelf\/nope" \(known: @storyshelf\/core, storyshelf\)/u,
    );
  });
});

describe("renderChangeset", () => {
  it("writes front matter that parses back, and the message as the body", () => {
    const text = renderChangeset({
      packages: ["@storyshelf/core", "storyshelf"],
      bump: "minor",
      message: "  Added: a thing (#1)  ",
    });
    assert.equal(
      text,
      '---\n"@storyshelf/core": minor\n"storyshelf": minor\n---\n\nAdded: a thing (#1)\n',
    );
    const parsed = parseChangeset(text, "x.md");
    assert.deepEqual(parsed.releases, [
      { name: "@storyshelf/core", bump: "minor" },
      { name: "storyshelf", bump: "minor" },
    ]);
    assert.equal(parsed.body, "Added: a thing (#1)");
  });

  it("uses the placeholder without a message, and CI refuses a file that keeps it", () => {
    const text = renderChangeset({ packages: ["storyshelf"], bump: "patch" });
    assert.match(text, new RegExp(PLACEHOLDER_BODY.slice(0, 20), "u"));
    const problems = malformedChangesets([".changeset/new.md"], () => text);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /replace the placeholder/u);
    assert.deepEqual(
      malformedChangesets([".changeset/new.md"], () =>
        text.replace(PLACEHOLDER_BODY, "Fixed: x (#1)"),
      ),
      [],
    );
  });

  it("refuses an unknown bump or no package", () => {
    assert.throws(() => renderChangeset({ packages: ["storyshelf"], bump: "huge" }), /huge/u);
    assert.throws(() => renderChangeset({ packages: [], bump: "patch" }), /at least one package/u);
  });
});

/** The first name the word lists produce when `random` always picks index 0. */
const isFirstName = (name) => name === "brave-apples-dance";

describe("changesetName", () => {
  it("builds three words and skips a name that is taken", () => {
    const picks = [0, 0, 0, 1, 1, 1];
    const random = () => picks.shift();
    assert.equal(changesetName(random, isFirstName), "calm-bears-glow");
  });

  it("gives up when every name is taken", () => {
    assert.throws(
      () =>
        changesetName(
          () => 0,
          () => true,
        ),
      /free changeset name/u,
    );
  });
});

describe("releaseBranchVersion", () => {
  it("reads the version of release/v<version> and nothing else", () => {
    assert.equal(releaseBranchVersion("release/v0.9.0"), "0.9.0");
    assert.equal(releaseBranchVersion("release/v10.2.31"), "10.2.31");
    for (const other of [
      "release/0.9.0",
      "release/v0.9",
      "release/v0.9.0-next",
      "feature/release/v0.9.0",
      "main",
      "",
      undefined,
    ]) {
      assert.equal(releaseBranchVersion(other), null);
    }
  });
});

const releaseManifest = (version, extra = {}) =>
  JSON.stringify({ name: "@storyshelf/core", version, ...extra }, null, 2);

/** `releaseProblems` for release 0.9.0 whose manifests went from 0.8.0 to 0.9.0 unless `files` says otherwise. */
const runRelease = (entries, files = {}, published = []) =>
  releaseProblems({
    version: "0.9.0",
    entries,
    published,
    readBase: (path) => files[`base:${path}`] ?? releaseManifest("0.8.0"),
    readHead: (path) => files[`head:${path}`] ?? releaseManifest("0.9.0"),
  });

describe("releaseProblems, a valid release", () => {
  it("passes new versions, the changelog and consumed changesets", () => {
    assert.deepEqual(
      runRelease([
        { status: "M", path: "packages/core/package.json" },
        { status: "M", path: "packages/app/package.json" },
        { status: "M", path: "CHANGELOG.md" },
        { status: "M", path: "config/version-manifest.json" },
        { status: "D", path: ".changeset/brave-apples-dance.md" },
        { status: "D", path: ".changeset/calm-bears-glow.md" },
      ]),
      [],
    );
  });

  it("leaves the changelog alone and still counts the changesets README as foreign", () => {
    assert.deepEqual(runRelease([{ status: "M", path: "CHANGELOG.md" }]), []);
    assert.deepEqual(runRelease([{ status: "M", path: ".changeset/README.md" }]), [
      ".changeset/README.md is not part of a release",
    ]);
    assert.deepEqual(runRelease([{ status: "D", path: "config/version-manifest.json" }]), [
      "config/version-manifest.json is not part of a release",
    ]);
  });
});

describe("releaseProblems, a branch that is not only a release", () => {
  it("fails anything else a release branch changes", () => {
    const problems = runRelease([
      { status: "M", path: "packages/core/package.json" },
      { status: "M", path: "packages/core/src/index.ts" },
      { status: "A", path: "docs/notes.md" },
    ]);
    assert.deepEqual(problems, [
      "packages/core/src/index.ts is not part of a release",
      "docs/notes.md is not part of a release",
    ]);
  });

  it("fails a changeset that is added or edited, not deleted", () => {
    assert.deepEqual(runRelease([{ status: "A", path: ".changeset/new-one.md" }]), [
      ".changeset/new-one.md must be deleted by a release, not changed",
    ]);
  });

  it("fails a manifest that changes more than its version, or to another version", () => {
    const entry = [{ status: "M", path: "packages/core/package.json" }];
    const wider = releaseManifest("0.9.0", { dependencies: { left: "1.0.0" } });
    assert.deepEqual(runRelease(entry, { "head:packages/core/package.json": wider }), [
      "packages/core/package.json changes more than its version",
    ]);
    assert.deepEqual(
      runRelease(entry, { "head:packages/core/package.json": releaseManifest("0.9.1") }),
      ["packages/core/package.json is at 0.9.1, not 0.9.0"],
    );
  });

  it("fails a manifest it cannot read", () => {
    assert.deepEqual(
      runRelease([{ status: "M", path: "packages/core/package.json" }], {
        "head:packages/core/package.json": "{",
      }),
      ["packages/core/package.json cannot be read on both sides"],
    );
  });
});

describe("releaseProblems, every published manifest", () => {
  const changed = [{ status: "M", path: "packages/core/package.json" }];

  it("passes when the manifests the release did not touch are already at the version", () => {
    assert.deepEqual(
      runRelease(changed, {}, ["packages/core/package.json", "packages/app/package.json"]),
      [],
    );
  });

  it("fails a published package left at the old version, naming it", () => {
    assert.deepEqual(
      runRelease(changed, { "head:packages/app/package.json": releaseManifest("0.8.0") }, [
        "packages/core/package.json",
        "packages/app/package.json",
      ]),
      ["packages/app/package.json is still at 0.8.0, not 0.9.0"],
    );
  });

  it("fails an untouched manifest it cannot read", () => {
    assert.deepEqual(
      runRelease(changed, { "head:packages/app/package.json": "{" }, ["packages/app/package.json"]),
      ["packages/app/package.json cannot be read"],
    );
  });
});

const read = (name) => () => `---\n"${name}": patch\n---\n\nFixed: a thing.\n`;

describe("malformedChangesets, unknown packages", () => {
  const file = ".changeset/typo.md";

  it("fails a package that is not published here, with the file and the name", () => {
    const problems = malformedChangesets([file], read("@storyshelf/nope"), ["@storyshelf/core"]);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /\.changeset\/typo\.md: unknown package "@storyshelf\/nope"/u);
  });

  it("passes a known package, and does not check names without a list", () => {
    assert.deepEqual(
      malformedChangesets([file], read("@storyshelf/core"), ["@storyshelf/core"]),
      [],
    );
    assert.deepEqual(malformedChangesets([file], read("@storyshelf/nope")), []);
  });
});

const file = (kind, schema) =>
  `---\n"@storyshelf/core": minor\n---\n\n${kind}: drops a column\n\nDetails.\n${schema}\n`;

describe("checkSchemaBreak", () => {
  const added = [".changeset/drop-column.md"];
  const run = (text, extra = {}) =>
    checkSchemaBreak({ labels: ["schema-break"], added, read: () => text, ...extra });

  it("passes any pull request without the label", () => {
    assert.equal(checkSchemaBreak({ labels: [], added: [], read: () => "" }).ok, true);
  });

  it("passes a Breaking changeset whose Schema line names the step", () => {
    assert.equal(
      run(file("Breaking", "Schema: drops builds.legacy_flag (contract step)")).ok,
      true,
    );
  });

  it("fails without a changeset, or with a non-Breaking kind", () => {
    assert.equal(run("", { added: [] }).ok, false);
    assert.equal(run(file("Changed", "Schema: drops builds.legacy_flag")).ok, false);
    assert.match(run(file("Changed", "Schema: x")).reason, /Breaking:/u);
  });

  it("fails without a Schema line, or with Schema: none", () => {
    assert.equal(run(file("Breaking", "")).ok, false);
    assert.equal(run(file("Breaking", "Schema: none")).ok, false);
    assert.equal(run(file("Breaking", "Schema: none.")).ok, false);
    assert.equal(run(file("Breaking", "Schema:")).ok, false);
  });

  it("ignores the changesets README and an unreadable changeset", () => {
    assert.equal(run("x", { added: [".changeset/README.md"] }).ok, false);
    assert.equal(run("no front matter").ok, false);
  });
});

const verdictOf = (changed, files) =>
  checkSchemaLine({ changed, added: Object.keys(files), read: (path) => files[path] });
const changeset = (body) => `---\n"@storyshelf/db": minor\n---\n\n${body}\n`;
const withBody = (body, name = "@storyshelf/db") => ({
  file: "a.md",
  releases: [{ name, bump: "minor" }],
  body,
});

describe("isSchemaFile and checkSchemaLine", () => {
  const REAL = [
    "packages/db/src/postgres/ddl.ts",
    "packages/db/src/sqlite/migrate.ts",
    "packages/db/src/mysql/schema/build.ts",
    "packages/db/src/postgres/migration-session.ts",
    "packages/core/src/db/tables/build.ts",
    "packages/auth/src/auth-tables.ts",
  ];
  const NOT = [
    "packages/db/src/postgres/migrate.test.ts",
    "packages/db/src/sqlite/index.ts",
    "packages/core/src/db/tables/tables.test.ts",
    "packages/app/src/middleware/csrf.ts",
    "docs/testing.md",
  ];
  it("matches real schema paths and not tests or other code", () => {
    for (const path of REAL) {
      assert.equal(isSchemaFile(path), true, path);
    }
    for (const path of NOT) {
      assert.equal(isSchemaFile(path), false, path);
    }
  });

  it("passes a pull request that touches no schema file", () => {
    assert.equal(verdictOf(["packages/app/src/x.ts"], {}).ok, true);
  });
  it("fails a schema change without a changeset", () => {
    const verdict = verdictOf([REAL[0]], {});
    assert.equal(verdict.ok, false);
    assert.match(verdict.reason, /packages\/db\/src\/postgres\/ddl\.ts/u);
  });
  it("fails a changeset without a Schema: line, and one that says Schema: none", () => {
    const plain = { ".changeset/a.md": changeset("Added: a column") };
    assert.equal(verdictOf([REAL[0]], plain).ok, false);
    const none = { ".changeset/a.md": changeset("Added: a column\n\nSchema: none") };
    assert.equal(verdictOf([REAL[0]], none).ok, false);
  });
  it("passes a changeset with a real Schema: line", () => {
    const files = {
      ".changeset/a.md": changeset("Added: a column\n\nSchema: expand, nullable `x`"),
    };
    assert.equal(verdictOf([REAL[0]], files).ok, true);
  });
});

describe("checkSchemaLine and a bare none", () => {
  const SCHEMA = "packages/db/src/postgres/ddl.ts";
  it("refuses a bare none in any case, spacing or wrapping", () => {
    const lines = [
      "Schema: NONE",
      "Schema:none",
      "Schema:\tNone  ",
      "Schema: none .",
      "Schema: none\r",
      "Schema: `none`",
      "Schema: **None**",
      "Schema: (none)",
      "Schema: none!",
      "Schema: no  schema  change",
      "Schema: n / a",
      "schema: none",
    ];
    for (const line of lines) {
      const files = { ".changeset/a.md": changeset(`Added: a column\n\n${line}`) };
      assert.equal(verdictOf([SCHEMA], files).ok, false, JSON.stringify(line));
    }
  });
  it("passes a step that only starts with the word none", () => {
    const files = {
      ".changeset/a.md": changeset("Added: a column\n\nSchema: none-null default on `x`"),
    };
    assert.equal(verdictOf([SCHEMA], files).ok, true);
  });
});

describe("databaseBlock", () => {
  it("says no schema changes when there is no real line", () => {
    assert.equal(
      databaseBlock([withBody("Added: a\n\nSchema: none")]),
      "### Database\n\nNo schema changes.",
    );
    assert.equal(databaseBlock([]), "### Database\n\nNo schema changes.");
  });
  it("lists one bullet per line with the package", () => {
    const text = databaseBlock([
      withBody("Added: a\n\nSchema: expand `a`\nSchema: backfill `b` (batched job)"),
      withBody("Fixed: c\n\nSchema: none", "@storyshelf/core"),
    ]);
    assert.equal(
      text,
      "### Database\n\n- expand `a` (@storyshelf/db)\n- backfill `b` (batched job) (@storyshelf/db)",
    );
  });
  it("adds the stop-the-world line for a Breaking changeset with a step", () => {
    const text = databaseBlock([withBody("Breaking: drop x\n\nSchema: contract, drop `x`")]);
    assert.match(text, /stop-the-world: stop every copy before migrating/u);
    assert.doesNotMatch(
      databaseBlock([withBody("Added: a\n\nSchema: expand `a`")]),
      /stop-the-world/u,
    );
  });
});
