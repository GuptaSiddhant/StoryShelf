/**
 * What a new row holds in the columns a fixture rarely cares about: each column's database default,
 * or null. Spread first into a hand-written row (`{ ...PROJECT_ROW_DEFAULTS, id: "p1", … }`).
 */
import type { Baseline, Build, Project, Snapshot, User } from "../schema/index.ts";

export const PROJECT_ROW_DEFAULTS = {
  storybookMeta: null,
  runA11y: true,
  runTests: false,
  switchStories: false,
  strictEnvironment: false,
  detectUnstable: true,
  browser: "chromium",
  viewports: null,
  browsers: null,
  modesAllowlist: null,
  automigrate: false,
  aiProfile: null,
  reviewEnabled: true,
  reviewApprovals: 1,
  requireVerifiedDefault: true,
  storybookUrlTtlSeconds: null,
  componentOwners: null,
  cancelSuperseded: true,
} satisfies Partial<Project>;

export const BUILD_ROW_DEFAULTS = {
  branchVerified: null,
  retentionState: "available",
  testResults: null,
  captureGeneration: 0,
  reviewCycle: 0,
  reviewRequestedCycle: null,
  captureJobId: null,
  skippedFromBuildId: null,
  supersededByBuildId: null,
  idempotencyKey: null,
  manifestSha256: null,
} satisfies Partial<Build>;

export const SNAPSHOT_ROW_DEFAULTS = {
  sourceBuildId: null,
  comparisonImagePath: null,
  comparisonMetadata: null,
  mode: null,
  browser: "chromium",
  a11yViolations: null,
  unstable: null,
} satisfies Partial<Snapshot>;

export const BASELINE_ROW_DEFAULTS = {
  sourceBuildId: null,
  mode: null,
  browser: "chromium",
  previousScreenshotPath: null,
  previousFingerprint: null,
  previousSnapshotId: null,
  previousSourceBuildId: null,
  environmentMigratedAt: null,
} satisfies Partial<Baseline>;

export const USER_ROW_DEFAULTS = {
  passwordHash: null,
  displayNameOverride: null,
  authProvider: "oidc",
  disabled: false,
} satisfies Partial<User>;
