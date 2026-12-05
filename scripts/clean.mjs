#!/usr/bin/env node
import { spawnSync } from "node:child_process";
// oxlint-disable no-console
import { rmSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const cacheOnly = process.argv.includes("--cache-only");

const cacheDirs = [".turbo", "node_modules/.cache", "node_modules/.vite"];

const buildDirs = cacheOnly ? [] : ["dist", "build", ".vite", ".astro", "coverage", ".tsbuildinfo"];

function rm(p) {
  const full = join(root, p);
  if (!existsSync(full)) return false;
  rmSync(full, { recursive: true, force: true });
  console.log(`removed ${p}`);
  return true;
}

let removed = 0;
for (const d of [...cacheDirs, ...buildDirs]) if (rm(d)) removed += 1;

// packages/apps dist
import { readdirSync } from "node:fs";
/** Remove one package or app directory's cache and build output; returns how many were removed. */
function cleanEntry(base, name) {
  let count = 0;
  for (const sub of cacheOnly ? cacheDirs : [...cacheDirs, ...buildDirs]) {
    // sub like node_modules/.cache -> join base/entry/sub
    if (rm(join(base, name, sub))) count += 1;
  }
  // also always clean dist/build at package level even in cache-only? keep consistent with above
  if (!cacheOnly) {
    if (rm(join(base, name, "dist"))) count += 1;
    if (rm(join(base, name, ".turbo"))) count += 1;
  }
  return count;
}

for (const base of ["packages", "apps"]) {
  const dir = join(root, base);
  if (!existsSync(dir)) continue;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) removed += cleanEntry(base, e.name);
  }
}

// stop turbo daemon (clears in-memory cache)
const r = spawnSync("npx", ["turbo", "daemon", "clean"], { stdio: "ignore", shell: true });
if (r.status === 0) console.log("turbo daemon cleaned");

if (removed === 0) console.log("nothing to clean");
