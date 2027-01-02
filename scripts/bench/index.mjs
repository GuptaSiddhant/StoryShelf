// oxlint-disable-next-line unicorn/no-abusive-eslint-disable
/* oxlint-disable */
/**
 * Performance benchmark on `fixtures/storybook-10` (issue #853). Run: `nub run bench`.
 *
 * Starts the real app (SQLite, local storage, Playwright at 2 pages, jobs at concurrency 1), uploads
 * the fixture with the built CLI three times (first, unchanged, one file changed; every upload is `--full`, so "unchanged" is a full capture of an unchanged build, the row ADR 0052's gate measures) and reports
 * what each upload cost (bytes sent, CLI and server CPU; `BENCH_CLI=<path>` times another CLI),
 * storage, capture, published serving, database work and app pages. One warm-up run is dropped,
 * then the median of `--runs` (default 3) runs is printed as a table and as one JSON line.
 * Needs the built `dist/` of the app, cli, core, @storyshelf/db/sqlite and runner
 * (`nubx turbo build`), a built `fixtures/storybook-10` and Chromium; it is not part of `turbo verify`.
 *
 *   nub run bench [-- --runs 3] [--out results.json] [--large] [--switch-stories]
 *
 * `--large` runs it on the generated Storybook of `scripts/bench/large-fixture.mjs` instead
 * (341 stories and 3 tests; built into `.tmp/bench-large/` on first use and cached by the generator's hash,
 * #1545). The method for reading two such runs is in docs/testing.md.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./harness.mjs";
import { ensureLargeFixture } from "./large-fixture.mjs";
import { render } from "./report.mjs";
import { DEFAULT_FIXTURE, runOnce } from "./run.mjs";
import { medianOf } from "./stats.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const runs = Number(flag("--runs", 3));
const out = flag("--out", undefined);
// ADR 0052's speed gate: the same bench with the project's story switching on.
const switchStories = args.includes("--switch-stories");

const large = args.includes("--large");
const generated = large ? ensureLargeFixture() : undefined;
const FIXTURE = generated?.dir ?? DEFAULT_FIXTURE;

if (!existsSync(join(FIXTURE, "index.json"))) {
  console.error(
    "fixtures/storybook-10 is not built: (cd fixtures/storybook-10 && pnpm install && pnpm run build-storybook)",
  );
  process.exit(2);
}
const scratch = join(root, ".tmp/bench");
mkdirSync(scratch, { recursive: true });

const samples = [];
for (let at = 0; at <= runs; at += 1) {
  const label = at === 0 ? "warm-up (dropped)" : `run ${at}/${runs}`;
  console.error(`bench: ${label}`);
  const result = await runOnce(join(scratch, `data-${at}`), scratch, {
    switchStories,
    fixture: FIXTURE,
  });
  if (at > 0) samples.push(result);
}
rmSync(scratch, { recursive: true, force: true });

const summary = {
  fixture: large
    ? `generated large Storybook (${generated.hash.slice(0, 12)})`
    : "fixtures/storybook-10",
  runs,
  concurrency: { pages: 2, jobs: 1 },
  switchStories,
  node: process.version,
  ...medianOf(samples),
};
console.log(render(summary));
console.log(JSON.stringify(summary));
if (out) writeFileSync(out, JSON.stringify(summary, null, 2));
