---
"@storyshelf/core": minor
"@storyshelf/db": patch
"@storyshelf/app": patch
---

Breaking: core row types now require every column, as every database returns them (#1226).

The types in `@storyshelf/core/schema` are derived from the table definitions. These fields are no
longer optional (those that can be empty are `| null`):

- `User`: `passwordHash`, `displayNameOverride`, `authProvider`, `disabled`
- `Build`: `branchVerified`, `testResults`, `captureGeneration`, `reviewCycle`,
  `reviewRequestedCycle`, `captureJobId`, `skippedFromBuildId`, `supersededByBuildId`,
  `idempotencyKey`, `manifestSha256`, and the new `retentionState` (so `BuildSummary` too)
- `Baseline`: `sourceBuildId`, `mode`, `browser`, `previousScreenshotPath`, `previousFingerprint`,
  `previousSnapshotId`, `previousSourceBuildId`, `environmentMigratedAt`
- `Snapshot`: `sourceBuildId`, `comparisonImagePath`, `comparisonMetadata`, `mode`, `browser`,
  `a11yViolations`, `unstable` (so `SnapshotSummary` too)
- `Project`: `runA11y`, `runTests`, `switchStories`, `strictEnvironment`, `detectUnstable`,
  `browser`, `viewports`, `browsers`, `modesAllowlist`, `automigrate`, `aiProfile`, `reviewEnabled`,
  `reviewApprovals`, `requireVerifiedDefault`, `storybookUrlTtlSeconds`, `componentOwners`,
  `cancelSuperseded`; `storybookMeta` is no longer `undefined`
- `Comment`: `mentions`

A custom database adapter must return every column: StoryShelf no longer fills in a default for a
row that lacks one. If you construct a row yourself, set these fields; if you only read rows, there
is nothing to do. `SnapshotModel.listByBuildOmitting` now returns rows without the omitted columns
in their type, and the `OptionalSnapshotKey` type is gone. `@storyshelf/core/test-helpers` adds the
`*_ROW_DEFAULTS` objects, and its fake database now fills column defaults on insert, as a real
database does.

Schema: no step to take; only TypeScript types change, no table, column or index
