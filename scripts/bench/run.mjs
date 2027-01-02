// oxlint-disable-next-line unicorn/no-abusive-eslint-disable
/* oxlint-disable */
/** One benchmark iteration (issue #853): three uploads, the capture of each, serving and pages. */
import { cpSync, readFileSync, rmSync, appendFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { root, SLUG, startApp, storageReport, TOKEN, upload, waitForBuild } from "./harness.mjs";
import { captureReport, pagesReport, servingReport } from "./measure.mjs";
import { assertSwitched } from "./switching.mjs";

/** `BENCH_FIXTURE` points the bench at another built Storybook (a large generated one, #1050). */
export const DEFAULT_FIXTURE =
  process.env.BENCH_FIXTURE ?? join(root, "fixtures/storybook-10/storybook-static");

/** A copy of the built Storybook with one asset changed by one byte (a one-file change). */
function changedCopy(into, FIXTURE) {
  rmSync(into, { recursive: true, force: true });
  cpSync(FIXTURE, into, { recursive: true });
  const assets = join(into, "assets");
  const target = readdirSync(assets).find((name) => name.endsWith(".js"));
  appendFileSync(join(assets, target), "\n/* bench: one-file change */\n");
  return { dir: into, file: `assets/${target}` };
}

function firstStory(FIXTURE) {
  const index = JSON.parse(readFileSync(join(FIXTURE, "index.json"), "utf8"));
  const entry = Object.values(index.entries).find((one) => one.type === "story");
  return { id: entry.id, importPath: entry.importPath };
}

/** Upload, wait for the capture to end, and report it with the storage afterwards. */
async function step(system, buildDir, sha) {
  system.dbCalls.length = 0;
  const startedAt = performance.now();
  const { id: buildId, cost } = await upload(system, buildDir, sha);
  const waited = await waitForBuild(system, buildId);
  const capture = await captureReport(system, buildId, waited, startedAt);
  return { buildId, cost, capture, storage: storageReport(system.dir) };
}

/** `options.fixture` is the built Storybook to upload (default: `FIXTURE`); `--large` passes the generated one. */
export async function runOnce(dir, scratch, options = {}) {
  const FIXTURE = options.fixture ?? DEFAULT_FIXTURE;
  const system = await startApp(dir, options);
  try {
    const story = firstStory(FIXTURE);
    const first = await step(system, FIXTURE, "1111111");
    // Only a baselined story may switch, and nothing is a baseline until it is approved (#1050).
    const approved = await fetch(
      `${system.base}/api/v1/projects/${SLUG}/builds/${first.buildId}/approve-all`,
      { method: "POST", headers: { authorization: `Bearer ${TOKEN}` } },
    );
    if (!approved.ok) throw new Error(`approve-all answered ${approved.status}`);
    const unchanged = await step(system, FIXTURE, "2222222");
    assertSwitched(options.switchStories, unchanged.capture.switching);
    // The row ADR 0052's speed gate measures is a FULL capture of an unchanged build: the upload
    // passes `--full`, so every story renders again. A smaller count means affected capture ran.
    if (unchanged.capture.snapshots !== first.capture.snapshots) {
      throw new Error(
        `unchanged build captured ${unchanged.capture.snapshots} of ${first.capture.snapshots} snapshots: not a full capture`,
      );
    }
    const changed = changedCopy(join(scratch, "changed"), FIXTURE);
    const oneFile = await step(system, changed.dir, "3333333");
    return {
      storage: {
        firstUpload: first.storage,
        unchanged: unchanged.storage,
        oneFileChange: oneFile.storage,
      },
      changedFile: changed.file,
      upload: { first: first.cost, unchanged: unchanged.cost, oneFileChange: oneFile.cost },
      capture: {
        first: first.capture,
        unchanged: unchanged.capture,
        oneFileChange: oneFile.capture,
      },
      serving: await servingReport(system, first.buildId, story.id),
      pages: await pagesReport(system, first.buildId, story.importPath),
    };
  } finally {
    await system.stop();
  }
}
