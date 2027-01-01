# Retention

> Part of the [StoryShelf architecture spec](./README.md).

## Retention & Purge

Screenshots accumulate fast. Everything below the **baseline** is transient; the baseline is the truth.

### What is never purged

- Default-branch `baselines/**` files/rows (feature branches TTL'd — see below) and builds bearing a `persistent` label (release/tag builds) and their storage files

### What is purged

- **Builds in a terminal state** (`approved`/`rejected`/`failed`/`cancelled`) older than `purgeTtlDays` (no default: the daily purge is opt-in; a manual purge without `ttlDays` uses `purgeTtlDays` when it is set, else 30).
- **Old builds of a branch**: retain the most recent build per branch (it is the branch's "current" state and powers the PR status link); purge older ones past TTL.
- Builds stuck in `capturing`/`comparing`/`reviewing` are **not** purged (a `reviewing` build must not vanish before review).
- **`pending` builds** (waiting for a review verdict, ADR 0013 decision 9; `core/src/retention/pending.ts`): purged once their last activity (the build's `updated_at`, its newest comment, its newest `build_reviews` row) is older than `purgeTtlDays`. A pending build replaced by a newer one on its branch with no attempts, comments or verdicts is "superseded" and leaves at the same window; the latest-per-branch rule does not shield pending builds, and persistent ones are kept. No new status.
- **Stale branch baselines:** branches whose latest build is older than `branchTtlDays` (default 30, `null` = disabled) are GC'd (`purgeStaleBranches` in `packages/core/src/retention/purge.ts`, which calls `BaselineModel.removeForBranch`). That deletes the branch's `baselines` rows. A baseline's file is deleted directly only when it is a legacy `baselines/{branch}/**` file. Content-addressed screenshots are shared, so they are not deleted here: the screenshot sweep (`retention/screenshot-sweep.ts`, which runs after branch GC) removes an unreferenced `{projectId}/content/{sha256}.png` once it has stood unreferenced for 24 h. The default branch is never GC'd.

### Insights, AI usage and expired auth rows

The same daily timer deletes three kinds of rows that nothing else removes (#866). Each window is a `ShelfConfig` setting in days, and `null` keeps the table's rows:

- `insights`: every kind and status older than `insightsTtlDays` (default 180).
- `ai_usage`: rows older than `aiUsageTtlDays` (default 400, so every per-project budget window still sees its history).
- `session` and `verification`: rows whose `expires_at` passed more than `expiredAuthTtlDays` ago (default 7). Better Auth never sweeps these tables, so `Auth.purgeExpired` (implemented in `@storyshelf/auth`) does it.

Every delete goes through `deleteInBatches` (`@storyshelf/core/utils`): 500 rows per read, at most 40 batches per pass, the rest on the next pass. This sweep runs even when branch GC is off.

### How a claimed purge removes a build

Purge claims a build first, then finishes it in recorded steps (ADR 0039 decision 2; `packages/core/src/retention/build-deletion.ts`). Nothing is deleted before the tombstone commits:

1. **Claim.** An atomic check that no baseline or investigation still protects the build moves `builds.retention_state` from `available` to `deleting`. A `deleting` build never returns to service and admits no new reference.
2. **Release content** (`content` step). The build's shared content uses are released, once per hash.
3. **Delete storage** (`storage` step). The build's `{projectId}/builds/{buildId}/` objects are deleted. This happens outside any database transaction.
4. **Remove rows** (`rows` step). The build row and its dependent rows are removed in one transaction. This is the only transactional step: storage and the database are two systems and cannot be changed atomically, so the order above is what keeps a crash recoverable.

Each step is recorded durably. A crash between steps leaves the build `deleting`, and the next run resumes at the first unfinished step. A step that runs before its predecessor is recorded fails instead of continuing. The tombstone never expires; only the cleaner may remove it.

**Resume.** Every claimed purge first lists the project's `deleting` builds, then claims the new candidates and finishes all `deleting` builds, including those an earlier run left half done (`packages/core/src/retention/purge-claimed.ts`). A build another cleaner already finished counts as `already-gone`. A build whose deletion fails is logged and stays `deleting` for the next run, and it does not stop the others. The purge response's `resumed` counts the builds an earlier run had claimed.

Branch baselines follow the same fenced lifecycle when the database has the capability (ADR 0039).

### Orphaned baselines

When a story is renamed or removed from Storybook, its baseline is never touched by normal builds. On each **default-branch** build, diff `index.json` against the `baselines` table and remove baselines whose `story_id` no longer exists. Removal follows the same rules as the stale-branch bullet above: the rows go, a legacy `baselines/**` file is deleted directly, and content-addressed screenshots are left to the screenshot sweep.

### The previous image of a migrated baseline

When a known environment change replaces a baseline, the baseline row can keep the image it replaced (ADR 0038): `previous_screenshot_path`, `previous_fingerprint`, `previous_snapshot_id`, `previous_source_build_id` and `environment_migrated_at`. There is at most one per baseline.

- **Kept** while the baseline exists. Pixel changes, approvals and imports leave it alone; the next environment migration replaces it; deleting the baseline releases it. There is no separate TTL.
- **Swapped** only by the fenced baseline write (`BaselineModel.upsert` with `keepPreviousWhen`), in the one update that makes the new image active. The question "is this an environment change?" is asked again inside that transaction about the row being replaced, so of two builds racing to migrate a baseline only the first keeps an image. A refused or failed write changes neither the baseline nor the slot. Without the `buildReferenceLifecycle` capability nothing is kept.
- **Protected** from the screenshot sweep, which reads both paths of a baseline in one statement. A legacy per-branch image is copied to shared content first, so a released image is always the sweep's to reclaim.
- **Not a pin.** The previous source build is recorded, not referenced: it is purged as usual, and a replay of the previous image is then unavailable.

`storyshelf-server check-storage` reports missing previous images separately. **Capture does not ask for the swap yet** (#327): the release that reads the columns ships before the one that writes them, so that rolling back one release cannot collect a kept image (ADR 0053, decision 6).

### Trigger

- **Scheduled**: one in-server timer (`retention-timer.ts`, `branchGcIntervalMs` 24h interval clock, staggered 1h) runs branch GC (`branchTtlDays`, default 30) and, **only when `purgeTtlDays` is set explicitly** (no default, so an upgrade never starts deleting builds), the build purge with keep-latest-per-branch. The scheduled build purge runs only the `buildReferenceLifecycle` path (builds, released content, content GC) and does nothing without it, with one warning. Hosts map the setting: `apps/fly-app`, `apps/server-image` and `apps/dev-server` read `retention.purgeTtlDays` (config file); core reads no environment variable.
- **With `testing` enabled**, build purge and branch GC run only on a database with the `buildReferenceLifecycle` capability (ADR 0039): SQLite on a file, the Postgres postgres.js, `pg` and `./neon` presets (a pool, not a single injected `Client` or `PoolClient`) and `createMysqlDatabase` on a pool against MySQL 8 with InnoDB tables, all prepared at boot. Without it (Postgres on `./neon-http`, PGlite or a single injected connection; MySQL through the PlanetScale or TiDB preset, a single injected `Connection`, MariaDB, TiDB, Vitess or any server other than MySQL 8, each logged once at boot; or SQLite with retention paused by a baseline whose source build cannot be pinned, shown on the System page), branch GC is skipped (`retention-timer.ts`) and `POST /api/v1/admin/purge` answers `503` (`routers/admin.ts`); builds are retained. Hosting-only deployments are unaffected.
- **Manual**: `storyshelf-server purge` or `POST /api/v1/admin/purge` (admin; runs both build purge and branch GC and returns `{removedBuilds,removedBranches,removedBaselines}`, plus `protected` (builds a baseline or investigation still pins) and `resumed` (builds an earlier unfinished run had claimed) when the database has the capability).
