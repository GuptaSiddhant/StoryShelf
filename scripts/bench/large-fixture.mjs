/**
 * A large generated Storybook for the capture bench (#1545, from #1050's gate): `nub run bench:fixture`
 * writes it under `.tmp/bench-large/`, builds it with `fixtures/storybook-10`'s toolchain and
 * caches the build by a hash of everything it was generated from. `nub run bench -- --large`
 * uses it. Nothing it writes is committed and it is not a workspace (fixtures are independent
 * pnpm installs).
 *
 * Shape: 35 generated CSF files x 9 stories (315), each component inlining a deterministic
 * dataset (~160 KB of source) that it sorts, formats and renders as a table, plus `fixtures/storybook-10`'s hand-written
 * stories (the `Leaks` ones ADR 0052's gate needs). A real project's chunk weighs about that much.
 *
 *   node scripts/bench/large-fixture.mjs [--out .tmp/bench-large] [--files 35] [--force]
 *
 * Prints the built `storybook-static` directory on stdout (progress goes to stderr).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const root = join(import.meta.dirname, "../..");
export const BASE = join(root, "fixtures/storybook-10");
export const DEFAULT_OUT = join(root, ".tmp/bench-large");
export const DEFAULT_FILES = 35;
export const STORIES_PER_FILE = 9;
/** Records in each component's inlined dataset (~160 KB of source). */
const RECORDS = 700;
const STAMP = ".bench-large-hash";
/** What is hand-written in the base fixture and reused as is. */
const BASE_COPIES = [".storybook", "tsconfig.json", "pnpm-lock.yaml"];
const BASE_SOURCES = [
  "Accessibility.stories.tsx",
  "Button.stories.tsx",
  "Button.tsx",
  "Leaks.stories.tsx",
  "Themed.stories.tsx",
  "Viewport.stories.tsx",
];

/**
 * A linear congruential generator (Numerical Recipes constants) on doubles: a fixed seed, so a
 * rebuild is byte-identical. The product stays under 2^53, so the arithmetic is exact.
 */
function rng(seed) {
  const modulus = 4_294_967_296;
  let state = seed % modulus;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % modulus;
    return state / modulus;
  };
}

const WORDS =
  "amber anchor arrow basin beacon birch bridge canyon cedar cobalt coral crest delta ember fable fjord flint garnet glade harbor ivory jasper kestrel lagoon lantern maple meadow nectar onyx orchard pebble quartz ridge saffron summit thistle umber velvet willow yarrow zephyr".split(
    " ",
  );
const STATUS = ["active", "pending", "archived", "failed", "draft"];
const NAMES =
  "Orders Invoices Members Projects Tickets Releases Alerts Assets Reports Sessions Datasets Pipelines Webhooks Domains Teams Policies Secrets Clusters Builds Deploys Metrics Incidents Playbooks Labels Filters Exports Imports Audits Quotas Plans Seats Notes Tasks Cohorts Segments".split(
    " ",
  );

const pick = (random, list) => list[Math.floor(random() * list.length)];
const sentence = (random, count) =>
  Array.from({ length: count }, () => pick(random, WORDS)).join(" ");

/** The component's name for the `index`th generated file (a suffix once the names run out). */
export function componentName(index) {
  return NAMES[index % NAMES.length] + (index >= NAMES.length ? String(index) : "");
}

function records(name, index) {
  const random = rng(1000 + index * 7919);
  return Array.from({ length: RECORDS }, (_value, at) => ({
    id: `${name.toLowerCase()}-${at + 1}`,
    title: sentence(random, 3 + Math.floor(random() * 3)),
    owner: sentence(random, 2),
    note: sentence(random, 8 + Math.floor(random() * 8)),
    status: pick(random, STATUS),
    amount: Math.round(random() * 1e6) / 100,
    count: Math.floor(random() * 5000),
    updated: `2026-${String(1 + Math.floor(random() * 12)).padStart(2, "0")}-${String(1 + Math.floor(random() * 28)).padStart(2, "0")}`,
  }));
}

/** Shared primitives every component uses (a design system's base layer). */
const UI_SOURCE = `import type { CSSProperties, ReactNode } from "react";

export const palette = { ink: "#09090b", mute: "#52525b", line: "#e4e4e7", soft: "#f4f4f5", brand: "#1d4ed8", ok: "#15803d", warn: "#b45309", bad: "#b91c1c" } as const;

const font: CSSProperties = { fontFamily: "system-ui, sans-serif", fontSize: 13, color: palette.ink };

export function Frame({ title, children, width = 640 }: { title: string; children: ReactNode; width?: number }) {
  return (
    <section style={{ ...font, width, border: "1px solid " + palette.line, borderRadius: 8, overflow: "hidden", background: "#fff" }}>
      <header style={{ padding: "10px 14px", fontWeight: 600, borderBottom: "1px solid " + palette.line, background: palette.soft }}>{title}</header>
      <div>{children}</div>
    </section>
  );
}

export function Pill({ tone, children }: { tone: "ok" | "warn" | "bad" | "mute"; children: ReactNode }) {
  const color = tone === "mute" ? palette.mute : palette[tone];
  return <span style={{ ...font, fontSize: 11, color, border: "1px solid " + color, borderRadius: 999, padding: "1px 8px" }}>{children}</span>;
}

export const cell: CSSProperties = { ...font, padding: "6px 14px", textAlign: "left", borderBottom: "1px solid " + palette.soft, whiteSpace: "nowrap" };
export const head: CSSProperties = { ...cell, color: palette.mute, fontWeight: 500, background: "#fff" };
`;

function dataSource(name, index) {
  const lower = name.toLowerCase();
  return `export interface ${name}Row { id: string; title: string; owner: string; note: string; status: string; amount: number; count: number; updated: string }\nexport const ${lower}Rows: ${name}Row[] = ${JSON.stringify(records(name, index))};\n`;
}

/** The table the component renders once it has rows. */
function tableSource() {
  return `      {state === "ready" && shown.length > 0 && (
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead>
            <tr>
              {["Title", "Owner", "Status", "Amount", "Count", "Updated"].map((label) => (
                <th key={label} style={{ ...head, padding: pad + "px 14px" }}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, at) => (
              <tr key={row.id} style={{ background: at === open ? palette.soft : "#fff" }}>
                <td style={{ ...cell, padding: pad + "px 14px" }}>{row.title}</td>
                <td style={{ ...cell, padding: pad + "px 14px" }}>{row.owner}</td>
                <td style={{ ...cell, padding: pad + "px 14px" }}><Pill tone={tone(row.status)}>{row.status}</Pill></td>
                <td style={{ ...cell, padding: pad + "px 14px" }}>{money.format(row.amount)}</td>
                <td style={{ ...cell, padding: pad + "px 14px" }}>{row.count.toLocaleString("en-US")}</td>
                <td style={{ ...cell, padding: pad + "px 14px" }}>{row.updated}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><td colSpan={3} style={{ ...cell, fontWeight: 600 }}>{shown.length} shown</td><td colSpan={3} style={{ ...cell, fontWeight: 600 }}>{money.format(total)}</td></tr>
          </tfoot>
        </table>
      )}
`;
}

function componentSource(name) {
  const lower = name.toLowerCase();
  return `import { useMemo, useState } from "react";
import { cell, Frame, head, palette, Pill } from "./lib/ui";
import { ${lower}Rows, type ${name}Row } from "./${name}.data";

export type Sort = "title" | "amount" | "count" | "updated";
export interface ${name}Props {
  rows?: number;
  sort?: Sort;
  status?: string;
  dense?: boolean;
  width?: number;
  state?: "ready" | "empty" | "loading" | "error";
  query?: string;
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function tone(status: string): "ok" | "warn" | "bad" | "mute" {
  if (status === "active") return "ok";
  if (status === "pending" || status === "draft") return "warn";
  return status === "failed" ? "bad" : "mute";
}

function order(list: ${name}Row[], sort: Sort): ${name}Row[] {
  return list.toSorted((a, b) => (sort === "title" || sort === "updated" ? String(a[sort]).localeCompare(String(b[sort])) : Number(b[sort]) - Number(a[sort])));
}

export function ${name}({ rows = 12, sort = "title", status, dense = false, width = 640, state = "ready", query = "" }: ${name}Props) {
  const [open] = useState(0);
  const shown = useMemo(() => {
    const filtered = ${lower}Rows.filter((row) => (!status || row.status === status) && (query === "" || row.title.includes(query)));
    return order(filtered, sort).slice(0, rows);
  }, [rows, sort, status, query]);
  const total = useMemo(() => shown.reduce((sum, row) => sum + row.amount, 0), [shown]);
  const pad = dense ? 2 : 6;
  return (
    <Frame title="${name}" width={width}>
      {state === "loading" && <p style={{ ...cell, color: palette.mute }}>Loading ${lower}…</p>}
      {state === "error" && <p style={{ ...cell, color: palette.bad }}>Could not load ${lower}.</p>}
      {state === "empty" || (state === "ready" && shown.length === 0) ? <p style={{ ...cell, color: palette.mute }}>No ${lower} yet.</p> : null}
${tableSource()}    </Frame>
  );
}
`;
}

function storiesSource(name) {
  return `import type { Meta, StoryObj } from "@storybook/react-vite";
import { ${name} } from "./${name}";

const meta = {
  title: "Library/${name}",
  component: ${name},
  parameters: { layout: "padded" },
} satisfies Meta<typeof ${name}>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { rows: 8 } };
export const ByAmount: Story = { args: { rows: 10, sort: "amount" } };
export const ByCount: Story = { args: { rows: 10, sort: "count" } };
export const ByUpdated: Story = { args: { rows: 10, sort: "updated" } };
export const Dense: Story = { args: { rows: 18, dense: true } };
export const ActiveOnly: Story = { args: { rows: 8, status: "active" } };
export const Failed: Story = { args: { rows: 6, status: "failed", width: 760 } };
export const Empty: Story = { args: { state: "empty", width: 420 } };
export const Loading: Story = { args: { state: "loading", width: 420 } };
`;
}

/** The base fixture's config, lockfile and hand-written sources, plus a renamed `package.json`. */
function copyBase(out) {
  for (const stale of [...BASE_COPIES, "src", "package.json"])
    rmSync(join(out, stale), { recursive: true, force: true });
  mkdirSync(join(out, "src/lib"), { recursive: true });
  for (const name of BASE_COPIES) cpSync(join(BASE, name), join(out, name), { recursive: true });
  for (const name of BASE_SOURCES) cpSync(join(BASE, "src", name), join(out, "src", name));
  const pkg = JSON.parse(readFileSync(join(BASE, "package.json"), "utf8"));
  pkg.name = "storybook-large-fixture";
  pkg.description = "Generated large Storybook for the capture bench (#1545).";
  writeFileSync(join(out, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(join(out, "src/lib/ui.tsx"), UI_SOURCE);
}

/**
 * Write the Storybook project into `out` (replacing its sources, leaving `node_modules` and a
 * previous `storybook-static` alone). Pure in its inputs: the same `files` and base fixture always
 * give byte-identical files. Returns the number of generated stories.
 */
export function generateProject(out, files = DEFAULT_FILES) {
  copyBase(out);
  for (let index = 0; index < files; index += 1) {
    const name = componentName(index);
    writeFileSync(join(out, `src/${name}.data.ts`), dataSource(name, index));
    writeFileSync(join(out, `src/${name}.tsx`), componentSource(name));
    writeFileSync(join(out, `src/${name}.stories.tsx`), storiesSource(name));
  }
  return files * STORIES_PER_FILE;
}

/** Every file under `dir` except installs, builds and the stamp, as sorted relative paths. */
function sourceFiles(dir, at = dir) {
  const skip = new Set(["node_modules", "storybook-static", STAMP]);
  return readdirSync(at, { withFileTypes: true })
    .filter((entry) => !skip.has(entry.name))
    .flatMap((entry) =>
      entry.isDirectory()
        ? sourceFiles(dir, join(at, entry.name))
        : [relative(dir, join(at, entry.name))],
    )
    .toSorted();
}

/**
 * A hash of the generated project's files (names and bytes). It covers the generator and the
 * `fixtures/storybook-10` files it copies, so it changes when either does, and nothing else.
 */
export function hashProject(dir) {
  const hash = createHash("sha256");
  for (const file of sourceFiles(dir)) {
    hash.update(`${file}\0`);
    hash.update(readFileSync(join(dir, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** Progress goes to stderr, so stdout carries only the fixture's path. */
function log(message) {
  process.stderr.write(`${message}\n`);
}

function sh(command, args, cwd) {
  const done = spawnSync(command, args, { cwd, stdio: ["ignore", process.stderr, process.stderr] });
  if (done.status !== 0) throw new Error(`${command} ${args.join(" ")} failed (${done.status})`);
}

/** The real path of `path`, or of its nearest existing ancestor (symlinks resolved) plus the rest. */
function realPathOf(path) {
  const full = resolve(path);
  if (existsSync(full)) return realpathSync(full);
  const parent = dirname(full);
  return parent === full ? full : join(realPathOf(parent), basename(full));
}

/** Whether `path` exists and is a symbolic link (not followed). */
function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Whether a relative path is the base itself or leaves it. */
function escapes(path) {
  return path === "" || path.startsWith("..") || isAbsolute(path);
}

/**
 * `out` is emptied before generating, so it must be a directory of its own inside `.tmp/`, by its
 * real path: a symlink under `.tmp/` that points at tracked files is refused too.
 */
export function assertSafeOut(out, repo = root) {
  const scratch = realPathOf(join(repo, ".tmp"));
  const scratchInRepo = relative(realPathOf(repo), scratch);
  const inside = relative(scratch, realPathOf(out));
  // A `.tmp` that is itself a link (to the repository, `fixtures/` or elsewhere) is not a scratch directory.
  if (isLink(join(repo, ".tmp")) || escapes(scratchInRepo) || escapes(inside)) {
    throw new Error(
      `bench-large: --out must be a directory inside .tmp/ (it is emptied before generating), got ${out}`,
    );
  }
}

/**
 * Generate and build the large Storybook, unless the build on disk already carries the hash of
 * what would be generated. Returns `{ dir, built, hash, stories }`; `dir` is its `storybook-static`.
 */
export function ensureLargeFixture({
  out = DEFAULT_OUT,
  files = DEFAULT_FILES,
  force = false,
} = {}) {
  assertSafeOut(out);
  const dir = join(out, "storybook-static");
  mkdirSync(out, { recursive: true });
  const stories = generateProject(out, files);
  const hash = hashProject(out);
  if (!force && isBuilt(out, hash)) return { dir, built: false, hash, stories };
  log(`bench-large: building ${files} files in ${relative(root, out)} (${hash.slice(0, 12)})`);
  build(out, hash);
  return { dir, built: true, hash, stories };
}

/** Whether `out` holds a finished build of exactly the files that hash. */
function isBuilt(out, hash) {
  const stamp = join(out, STAMP);
  return (
    existsSync(join(out, "storybook-static/index.json")) &&
    existsSync(stamp) &&
    readFileSync(stamp, "utf8").trim() === hash
  );
}

/** Install with the base fixture's lockfile and build; the stamp is written last. */
function build(out, hash) {
  rmSync(join(out, STAMP), { force: true });
  rmSync(join(out, "storybook-static"), { recursive: true, force: true });
  sh("pnpm", ["install", "--frozen-lockfile", "--ignore-workspace"], out);
  sh("pnpm", ["run", "build-storybook"], out);
  writeFileSync(join(out, STAMP), `${hash}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const result = ensureLargeFixture({
    out: resolve(flag("--out", DEFAULT_OUT)),
    files: Number(flag("--files", DEFAULT_FILES)),
    force: args.includes("--force"),
  });
  log(
    `bench-large: ${result.built ? "built" : "cached"} ${result.hash.slice(0, 12)}, ${result.stories} generated stories`,
  );
  process.stdout.write(`${result.dir}\n`);
}
