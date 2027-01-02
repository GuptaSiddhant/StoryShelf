import type { CatalogEntry } from "@storyshelf/core/catalog";
import type {
  Baseline,
  Build,
  BuildLabel,
  LabelType,
  BuildComponent,
  CaptureAttempt,
  CaptureLog,
  Comment,
  Project,
  Snapshot,
} from "@storyshelf/core/schema";
import { hoursAgo } from "./time.ts";

/**
 * Fixed, realistic data for the page stories: one project ("Design system") with a published
 * default-branch build, a feature branch under review, and builds that failed, are capturing or were
 * rejected. Ids are fixed ULID-shaped strings; nothing is random and nothing reads the clock.
 * Typed with the real row types so a schema change breaks the stories at compile time.
 */
const id = (suffix: string): string => `01JD000000000000000000${suffix}`;

export const PROJECT_ID = id("PRJ001");
export const OTHER_PROJECT_ID = id("PRJ002");
export const BUILD_MAIN = id("BLD001");
export const BUILD_REVIEW = id("BLD002");
export const BUILD_FAILED = id("BLD003");
export const BUILD_CAPTURING = id("BLD004");
export const BUILD_REJECTED = id("BLD005");
/** An older build of the capturing build's branch, cancelled when that newer commit arrived (ADR 0045). */
export const BUILD_SUPERSEDED = id("BLD013");
export const BUILD_CANCELLED = id("BLD006");
/** An approved build whose Storybook retention already removed. */
export const BUILD_PURGED = id("BLD012");
/** Skipped builds (ADR 0044), one per state of the source they repeat. */
export const BUILD_SKIPPED = id("BLD007");
export const BUILD_SKIPPED_REJECTED_SOURCE = id("BLD008");
export const BUILD_SKIPPED_PURGED_STORYBOOK = id("BLD009");
export const BUILD_SKIPPED_SOURCE_GONE = id("BLD010");
export const BUILD_SKIPPED_MANY_FILES = id("BLD011");

export const project: Project = {
  switchStories: false,
  strictEnvironment: false,
  detectUnstable: true,
  browser: "chromium",
  viewports: null,
  browsers: null,
  modesAllowlist: null,
  automigrate: false,
  aiProfile: null,
  requireVerifiedDefault: true,
  storybookUrlTtlSeconds: null,
  componentOwners: null,
  cancelSuperseded: true,
  id: PROJECT_ID,
  name: "Design system",
  slug: "design-system",
  gitRepository: "acme/design-system",
  gitDefaultBranch: "main",
  pixelThreshold: 0.1,
  maxDiffRatio: 0.001,
  publicBranchRegex: null,
  storybookMeta: null,
  executePlay: true,
  playTimeoutMs: 10_000,
  runA11y: true,
  runTests: false,
  reviewEnabled: true,
  reviewApprovals: 1,
  createdAt: hoursAgo(24 * 60),
  updatedAt: hoursAgo(24 * 60),
};

export const otherProject: Project = {
  ...project,
  id: OTHER_PROJECT_ID,
  name: "Web app",
  slug: "web-app",
  gitRepository: "acme/web-app",
};

const build = (overrides: Partial<Build> & Pick<Build, "id" | "gitSha" | "gitBranch">): Build => ({
  projectId: PROJECT_ID,
  isDefault: overrides.gitBranch === "main",
  authorEmail: "ada@example.com",
  authorName: "Ada Lovelace",
  message: null,
  public: false,
  status: "approved",
  snapshotCount: 0,
  changedCount: 0,
  approvedCount: 0,
  rejectedCount: 0,
  inheritedCount: 0,
  affectedOnly: false,
  baselineSha: null,
  changedFiles: null,
  affectedImportPaths: null,
  testResults: null,
  branchVerified: null,
  retentionState: "available",
  captureGeneration: 0,
  reviewCycle: 0,
  reviewRequestedCycle: null,
  captureJobId: null,
  skippedFromBuildId: null,
  supersededByBuildId: null,
  idempotencyKey: null,
  manifestSha256: null,
  createdAt: hoursAgo(48),
  updatedAt: hoursAgo(48),
  ...overrides,
});

/** A skipped build: no snapshots, no upload; it names the build it repeats and what was compared. */
const skipped = (
  overrides: Partial<Build> & Pick<Build, "id" | "gitSha" | "gitBranch" | "skippedFromBuildId">,
  changedFiles: string[],
): Build =>
  build({
    status: "skipped",
    message: "docs: fix a typo",
    changedFiles: JSON.stringify(changedFiles),
    ...overrides,
  });

/** A backlog: six builds queued on `main` and a seventh on a feature branch, none started yet. */
export const backlogBuilds = (): Build[] =>
  Array.from({ length: 7 }, (_, index) =>
    build({
      id: id(`BKL${String(index + 1).padStart(3, "0")}`),
      gitSha: `b${index}c4d5e6`,
      gitBranch: index === 6 ? "feature/dark-tabs" : "main",
      status: "pending",
      message: `chore: queued commit ${index + 1}`,
      createdAt: hoursAgo(7 - index),
      updatedAt: hoursAgo(7 - index),
    }),
  );

export const skippedBuilds = (): Build[] => [...recentSkipped(), ...olderSkipped()];

const recentSkipped = (): Build[] => [
  skipped(
    {
      id: BUILD_SKIPPED,
      gitSha: "e4f5a6b",
      gitBranch: "main",
      skippedFromBuildId: BUILD_MAIN,
      baselineSha: "a1b2c3d",
      createdAt: hoursAgo(2),
      updatedAt: hoursAgo(2),
    },
    ["README.md", "docs/guide.md"],
  ),
];

const olderSkipped = (): Build[] => [
  skipped(
    {
      id: BUILD_SKIPPED_REJECTED_SOURCE,
      gitSha: "4c3b2a1",
      gitBranch: "feature/card-shadow",
      skippedFromBuildId: BUILD_REJECTED,
      baselineSha: "3b2a1c0",
      createdAt: hoursAgo(30),
      updatedAt: hoursAgo(30),
    },
    ["CHANGELOG.md"],
  ),
  skipped(
    {
      id: BUILD_SKIPPED_PURGED_STORYBOOK,
      gitSha: "7e8f9a0",
      gitBranch: "release/1.x",
      skippedFromBuildId: BUILD_PURGED,
      baselineSha: "0d1e2f3",
      createdAt: hoursAgo(24 * 20),
      updatedAt: hoursAgo(24 * 20),
    },
    ["package.json"],
  ),
  skipped(
    {
      id: BUILD_SKIPPED_SOURCE_GONE,
      gitSha: "b1c2d3e",
      gitBranch: "chore/ci",
      skippedFromBuildId: id("BLDGONE"),
      baselineSha: "f0e1d2c",
      createdAt: hoursAgo(72),
      updatedAt: hoursAgo(72),
    },
    [".github/workflows/ci.yml"],
  ),
  skipped(
    {
      id: BUILD_SKIPPED_MANY_FILES,
      gitSha: "9a8b7c6",
      gitBranch: "main",
      skippedFromBuildId: BUILD_MAIN,
      baselineSha: "a1b2c3d",
      createdAt: hoursAgo(6),
      updatedAt: hoursAgo(6),
    },
    Array.from({ length: 24 }, (_, index) => `docs/reference/page-${index + 1}.md`),
  ),
];

export const builds: Build[] = [
  build({
    id: BUILD_CAPTURING,
    gitSha: "5c4d3e2",
    gitBranch: "feature/dark-tabs",
    status: "capturing",
    authorName: "Grace Hopper",
    authorEmail: "grace@example.com",
    message: "feat(tabs): dark mode tab bar",
    snapshotCount: 11,
    createdAt: hoursAgo(0.1),
    updatedAt: hoursAgo(0.05),
  }),
  build({
    id: BUILD_REVIEW,
    gitSha: "9f8e7d6",
    gitBranch: "feature/button-radius",
    status: "reviewing",
    message: "feat(button): rounder corners",
    snapshotCount: 11,
    changedCount: 3,
    approvedCount: 0,
    inheritedCount: 4,
    baselineSha: "a1b2c3d",
    createdAt: hoursAgo(5),
    updatedAt: hoursAgo(4.5),
  }),
  build({
    id: BUILD_FAILED,
    gitSha: "7a6b5c4",
    gitBranch: "fix/modal-focus",
    status: "failed",
    authorName: "Alan Turing",
    authorEmail: "alan@example.com",
    message: "fix(modal): trap focus",
    createdAt: hoursAgo(20),
    updatedAt: hoursAgo(19.8),
  }),
  build({
    id: BUILD_MAIN,
    gitSha: "a1b2c3d",
    gitBranch: "main",
    status: "approved",
    message: "chore: bump dependencies",
    snapshotCount: 11,
    approvedCount: 11,
    createdAt: hoursAgo(48),
    updatedAt: hoursAgo(47),
  }),
  build({
    id: BUILD_CANCELLED,
    gitSha: "2d1c0b9",
    gitBranch: "feature/tooltip-arrow",
    status: "cancelled",
    authorName: "Alan Turing",
    authorEmail: "alan@example.com",
    message: "feat(tooltip): arrow placement",
    createdAt: hoursAgo(30),
    updatedAt: hoursAgo(29.9),
  }),
  build({
    id: BUILD_REJECTED,
    gitSha: "3b2a1c0",
    gitBranch: "feature/card-shadow",
    status: "rejected",
    authorName: "Grace Hopper",
    authorEmail: "grace@example.com",
    message: "feat(card): heavier shadow",
    snapshotCount: 11,
    changedCount: 2,
    rejectedCount: 2,
    createdAt: hoursAgo(96),
    updatedAt: hoursAgo(94),
  }),
  build({
    id: BUILD_SUPERSEDED,
    gitSha: "e4f5a6b",
    gitBranch: "feature/dark-tabs",
    status: "cancelled",
    supersededByBuildId: BUILD_CAPTURING,
    authorName: "Grace Hopper",
    authorEmail: "grace@example.com",
    message: "wip(tabs): dark mode tab bar",
    createdAt: hoursAgo(0.5),
    updatedAt: hoursAgo(0.1),
  }),
  build({
    id: BUILD_PURGED,
    gitSha: "0d1e2f3",
    gitBranch: "release/1.x",
    status: "approved",
    message: "chore: cut 1.x",
    snapshotCount: 11,
    approvedCount: 11,
    createdAt: hoursAgo(24 * 30),
    updatedAt: hoursAgo(24 * 30),
  }),
  ...skippedBuilds(),
];

const entry = (component: string, name: string, tags: string[] = ["autodocs"]): CatalogEntry => ({
  id: `kit-${component.toLowerCase()}--${name.toLowerCase().replaceAll(" ", "-")}`,
  title: `Kit/${component}`,
  name,
  importPath: `./src/${component}.stories.tsx`,
  type: "story",
  tags,
});

/** The Storybook catalog every build of the project publishes: six components, eleven stories. */
export const catalogEntries: CatalogEntry[] = [
  entry("Button", "Primary"),
  entry("Button", "Secondary"),
  entry("Button", "Danger"),
  entry("Card", "Default"),
  entry("Card", "Elevated"),
  entry("Badge", "Tones"),
  entry("Modal", "Open"),
  entry("Modal", "Confirm"),
  entry("Input", "Default"),
  entry("Input", "With error"),
  entry("Tabs", "Default"),
];

const NO_REVIEW = { reviewedBy: null, reviewedAt: null };

function snapshotsOf(
  buildId: string,
  statuses: Record<string, Snapshot["status"]>,
  ratios: Record<string, number> = {},
): Snapshot[] {
  return catalogEntries.map((story) => {
    const status = statuses[story.id] ?? "unchanged";
    const ratio = ratios[story.id] ?? 0;
    return {
      id: `${buildId.slice(-6)}-${story.id}`,
      projectId: PROJECT_ID,
      buildId,
      storyId: story.id,
      storyName: story.name,
      storyTitle: story.title,
      storyImportPath: story.importPath,
      designUrl: null,
      viewportName: "desktop",
      viewportWidth: 1280,
      viewportHeight: 800,
      screenshotPath: `${PROJECT_ID}/${buildId}/${story.id}.png`,
      diffPath: ratio > 0 ? `${PROJECT_ID}/${buildId}/${story.id}.diff.png` : null,
      diffPixels: Math.round(ratio * 1_024_000),
      diffRatio: ratio,
      diffPassed: ratio === 0,
      status,
      ...NO_REVIEW,
      infraHash: null,
      envChange: null,
      inherited: false,
      baselineId: status === "new" ? null : `base-${story.id}`,
      baselineVersion: hoursAgo(47),
      browser: "chromium",
      durationMs: 420,
      a11yViolations: null,
      createdAt: hoursAgo(5),
      updatedAt: hoursAgo(4.5),
      sourceBuildId: null,
      comparisonImagePath: null,
      comparisonMetadata: null,
      mode: null,
      unstable: null,
    };
  });
}

export const snapshots: Snapshot[] = [
  ...snapshotsOf(
    BUILD_MAIN,
    Object.fromEntries(catalogEntries.map((story) => [story.id, "approved" as const])),
  ),
  ...snapshotsOf(
    BUILD_REVIEW,
    {
      "kit-button--primary": "changed",
      "kit-button--secondary": "changed",
      "kit-card--elevated": "new",
      "kit-tabs--default": "changed",
    },
    { "kit-button--primary": 0.024, "kit-button--secondary": 0.019, "kit-tabs--default": 0.006 },
  ),
];

export const baselines: Baseline[] = catalogEntries.map((story) => ({
  id: `base-${story.id}`,
  projectId: PROJECT_ID,
  storyId: story.id,
  viewportName: "desktop",
  branch: "main",
  snapshotId: `${BUILD_MAIN.slice(-6)}-${story.id}`,
  sourceBuildId: BUILD_MAIN,
  screenshotPath: `${PROJECT_ID}/${BUILD_MAIN}/${story.id}.png`,
  infraHash: null,
  fingerprint: null,
  mode: null,
  browser: "chromium",
  previousScreenshotPath: null,
  previousFingerprint: null,
  previousSnapshotId: null,
  previousSourceBuildId: null,
  environmentMigratedAt: null,
  createdAt: hoursAgo(47),
  updatedAt: hoursAgo(47),
}));

export const comments: Comment[] = [
  {
    id: id("CMT001"),
    projectId: PROJECT_ID,
    buildId: BUILD_REVIEW,
    snapshotId: null,
    storyId: null,
    userId: "grace@example.com",
    body: "The radius change looks intentional. Please confirm with design before approving.",
    parentId: null,
    mentions: null,
    resolved: false,
    kind: "comment",
    resolvedAt: null,
    resolvedBy: null,
    createdAt: hoursAgo(4),
    updatedAt: hoursAgo(4),
  },
  {
    id: id("CMT002"),
    projectId: PROJECT_ID,
    buildId: BUILD_REVIEW,
    snapshotId: `${BUILD_REVIEW.slice(-6)}-kit-button--primary`,
    storyId: "kit-button--primary",
    userId: "alan@example.com",
    body: "Corners now match the Figma frame.",
    parentId: null,
    mentions: null,
    resolved: true,
    kind: "comment",
    resolvedAt: hoursAgo(2),
    resolvedBy: "grace@example.com",
    createdAt: hoursAgo(3),
    updatedAt: hoursAgo(2),
  },
];

/** The component rows each published build was catalogued into (one per story file). */
export const buildComponents: BuildComponent[] = [BUILD_MAIN, BUILD_REVIEW].flatMap((buildId) =>
  [...new Set(catalogEntries.map((story) => story.importPath))].map((importPath) => {
    const stories = catalogEntries.filter((story) => story.importPath === importPath);
    return {
      id: `${buildId.slice(-6)}-${importPath}`,
      projectId: PROJECT_ID,
      buildId,
      // The catalogue stores the normalized path: no leading "./".
      importPath: importPath.replace(/^\.\//u, ""),
      title: stories[0]?.title ?? importPath,
      storyCount: stories.length,
      hash: `${buildId.slice(-6)}-${stories.length}-${importPath.length}`.padEnd(64, "0"),
      createdAt: hoursAgo(5),
    };
  }),
);

const attemptOf = (
  n: string,
  buildId: string,
  attemptNo: number,
  patch: Partial<CaptureAttempt>,
): CaptureAttempt => ({
  id: id(`ATT${n}`),
  projectId: PROJECT_ID,
  buildId,
  attemptNo,
  status: "completed",
  error: null,
  reqId: `req_${n}`,
  storyCount: 12,
  failedCount: 0,
  queuedAt: hoursAgo(20),
  startedAt: hoursAgo(19.9),
  finishedAt: hoursAgo(19.8),
  createdAt: hoursAgo(20),
  updatedAt: hoursAgo(19.8),
  ...patch,
});

/**
 * Capture attempts: the failed build's one failed attempt, the review build's passed one, the
 * capturing build's running one, and the main build's retry (attempt 1 failed, attempt 2 passed
 * with a log long enough to be cut).
 */
export const captureAttempts: CaptureAttempt[] = [
  attemptOf("001", BUILD_FAILED, 1, {
    status: "failed",
    error: "page.goto: 404 for iframe.html\n    at capture (runner.ts:42)",
    reqId: null,
    storyCount: 0,
  }),
  attemptOf("002", BUILD_REVIEW, 1, {}),
  attemptOf("003", BUILD_CAPTURING, 1, {
    status: "running",
    storyCount: 0,
    finishedAt: null,
    startedAt: hoursAgo(0.2),
  }),
  attemptOf("004", BUILD_MAIN, 1, {
    status: "failed",
    error: "Timed out waiting for Storybook to start",
    failedCount: 3,
    finishedAt: hoursAgo(19.7),
  }),
  attemptOf("005", BUILD_MAIN, 2, { startedAt: hoursAgo(19.5), finishedAt: hoursAgo(19.3) }),
];

let logCount = 0;
const logLine = (
  attemptSuffix: string,
  buildId: string,
  seq: number,
  level: CaptureLog["level"],
  message: string,
  fields: string | null = null,
  at = hoursAgo(19.9),
): CaptureLog => ({
  id: id(`L${(logCount += 1).toString(36).toUpperCase().padStart(5, "0")}`),
  projectId: PROJECT_ID,
  buildId,
  attemptId: id(`ATT${attemptSuffix}`),
  seq,
  level,
  message,
  fields,
  createdAt: new Date(Date.parse(at) + seq * 1500).toISOString(),
});

/** Two thousand and a hundred lines: more than an attempt page shows. */
const longLog = Array.from({ length: 2100 }, (_, index) =>
  logLine(
    "005",
    BUILD_MAIN,
    index + 1,
    index % 700 === 699 ? "warn" : "info",
    index % 700 === 699 ? "story slow to settle" : `captured story ${index + 1}`,
    JSON.stringify({ index: index + 1 }),
    hoursAgo(19.5),
  ),
);

export const captureLogs: CaptureLog[] = [
  logLine("001", BUILD_FAILED, 1, "info", "capture started", '{"stories":12,"browser":"chromium"}'),
  logLine("001", BUILD_FAILED, 2, "warn", "story slow to settle", '{"storyId":"button--primary"}'),
  logLine("001", BUILD_FAILED, 3, "error", "page.goto: 404 for iframe.html"),
  logLine("002", BUILD_REVIEW, 1, "info", "capture started"),
  logLine("002", BUILD_REVIEW, 2, "info", "capture finished", '{"stories":12}'),
  logLine("003", BUILD_CAPTURING, 1, "info", "capture started", null, hoursAgo(0.2)),
  logLine("004", BUILD_MAIN, 1, "error", "Timed out waiting for Storybook to start"),
  ...longLog,
];

/** The project's label types: one with a link template, one without (the label pages' table and links). */
export const labelTypes: LabelType[] = [
  {
    id: id("LBT001"),
    projectId: PROJECT_ID,
    key: "pr",
    name: "Pull request",
    linkTemplate: "https://github.com/{repo}/pull/{value}",
    color: null,
    createdAt: hoursAgo(24 * 60),
  },
  {
    id: id("LBT002"),
    projectId: PROJECT_ID,
    key: "release",
    name: "Release",
    linkTemplate: null,
    color: null,
    createdAt: hoursAgo(24 * 60),
  },
];

const buildLabel = (n: number, buildId: string, typeKey: string, value: string): BuildLabel => ({
  id: id(`LBL00${n}`),
  projectId: PROJECT_ID,
  buildId,
  typeKey,
  value,
  createdAt: hoursAgo(24),
});

/** `pr=482` on two builds of the feature branches, `release=1.4` on the default-branch build. */
export const buildLabels: BuildLabel[] = [
  buildLabel(1, BUILD_REVIEW, "pr", "482"),
  buildLabel(2, BUILD_CAPTURING, "pr", "482"),
  buildLabel(3, BUILD_MAIN, "release", "1.4"),
];
