---
title: Retention & purge
description: What survives, what gets purged, and when — builds, screenshots, baselines, and branch GC.
---

Everything below the **baseline** is transient. Baselines are truth.

```mermaid
timeline
    title Build vs Baseline Retention
    section Build Upload
    Day 0 : Build uploaded — capture starts
    Day 1 : reviewing / approved
    section purgeTtlDays (opt-in, e.g. 30)
    Day 30 : Build purged — screenshots, diffs, metadata gone
    section Baselines (outlive builds)
    Day 30+ : Baselines persist
    Day 60 : Feature-branch baseline GC'd (branchTtlDays = 30)
    Day 90+ : Default-branch baseline never GC'd
```

## What survives purge

| What                                                                                             | Retention key                                      | Survives?                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build metadata, screenshots, diff overlays                                                       | `purgeTtlDays` (opt-in; manual purge: 30 if unset) | No — files removed in recorded, resumable steps, then the rows in one transaction                                                                             |
| Storybook `content/<hash>` (shared, one `content_uses` row for each build and content-hash pair) | 7-day grace after the last build releases it       | Yes — shared, collected after grace unless a live build's manifest names it (only where the database supports the build lifecycle; otherwise never collected) |
| Branch baselines (`baselines/{branch}/**`)                                                       | `branchTtlDays` (default 30, `null` = disabled)    | Until branch GC                                                                                                                                               |
| Default-branch baselines (`baselines/main/**`)                                                   | Never                                              | Yes                                                                                                                                                           |
| Builds bearing `persistent` label (git tags → `v1.2.3`)                                          | Never                                              | Yes, and their snapshots as baselines                                                                                                                         |

Retention keeps **the most recent build per branch** even past TTL — it’s the branch’s “current state” and powers label/PR links.

Builds that are being captured or reviewed (`capturing`/`comparing`/`reviewing`) are never purged. A `pending` build is handled by its own rule below.

## Pending builds

A build left `pending` waits for a [review verdict](/guides/review/#review-without-screenshots) (or for its capture to start), so the terminal-status rule never reaches it and it would otherwise accumulate. A `pending` build is purged once its **last activity** is older than `purgeTtlDays`: the later of its upload (last update), its newest comment and its newest verdict. A comment or verdict therefore keeps a build under review alive, and a build that a newer build on the same branch replaced, with no attempts, comments or verdicts, leaves at the same window. "The latest build per branch" does not shield a pending build: a branch that nobody reviews stops holding one after the window. Persistent builds are never purged. Purging a build removes its comments and verdicts with it.

Turning a project's review off accepts its pending builds that no capture worked on, in one pass when the setting is saved (see [Project settings](/guides/project-settings/#review)).

## Orphan & branch GC

- **Orphaned baselines:** a story renamed/removed from Storybook never gets a natural diff. On each default-branch build, StoryShelf diffs `index.json` against `baselines` and deletes baselines whose `story_id` no longer exists.
- **Stale branches:** a daily sweep (`branchGcIntervalMs` 24h, staggered 1h) deletes `baselines/{branch}/**` files and rows for branches whose latest build is older than `branchTtlDays`. Default branch never GC’d.
- **AI and auth rows:** the same daily sweep deletes insights older than `insightsTtlDays` (default 180), AI usage rows older than `aiUsageTtlDays` (default 400, which covers every budget window) and sessions and verifications `expiredAuthTtlDays` (default 7) after they expire. `null` keeps a table's rows. Deletes run in batches.

## Triggers

- **Scheduled:** one in-server timer runs the daily branch GC and, **only if you set `purgeTtlDays`** (`retention.purgeTtlDays` in the config file), the build purge too (there is no default, so upgrading never starts deleting builds). The scheduled purge needs retention to be active on the database (SQLite or Postgres via `createPostgresDatabase` today) and does nothing otherwise. The built-in servers read `SHELF_PURGE_TTL_DAYS`; in code, set `config.purgeTtlDays`.
- **With testing enabled**, retention works on **SQLite** (a database file) and on **Postgres through the `postgres.js` (default), `pg` and `./neon` (WebSocket) presets**: the server prepares the baseline pins at boot, and then purge and branch GC run, keeping any build a baseline still needs. Upgrade every server instance that shares a Postgres database before relying on it. On `pg` and `./neon` the capability needs a connection pool: a single `Client` or `PoolClient` you inject shares one session, so row locks prove nothing and it stays off. It also works on **MySQL 8** through `createMysqlDatabase` with a connection pool (a URL, host options or an injected `Pool`), when the tables are InnoDB and the binary log, if on, is not `STATEMENT`-based; upgrade every server instance first, as for Postgres. The other Postgres variants (`./neon-http`, whose transactions are sequential, and PGlite) and the other MySQL variants (the PlanetScale and TiDB presets, MariaDB, a single injected `Connection`) with testing do not purge yet: the server logs why once at boot, branch GC is skipped and admin purge answers `503` (builds are retained, and storage grows) until they gain the same support. Hosting-only deployments are unaffected.
- **Retention paused:** if a baseline's recorded source build is being deleted or belongs to another project, SQLite and Postgres keep retention off and the **System** page says "Retention is paused", naming the baseline and the build. Remove or repoint that baseline and restart the server; retention turns on at the next boot.
- **Manual:** `storyshelf-server purge` (in the instance project) or `POST /api/v1/admin/purge` (admin) — runs both sweeps and returns `{ removedBuilds, removedBranches, removedBaselines }`, plus `protected` (builds kept because a baseline still needs them) and `resumed` (builds an earlier interrupted run had started removing) on a database with testing retention.

Configure via `ShelfConfig` or env:

```ts
createShelfApp({
  config: {
    purgeTtlDays: 30,
    branchTtlDays: 30, // null to disable branch GC
    branchGcIntervalMs: 86_400_000,
  },
});
```

Uploads ≤ `maxInlineUnzipSize` (default 50 MB) are extracted inline so the published Storybook is live immediately; larger ones are published by a background `publish` job (see [Published Storybook](/concepts/publishing/)).

## Related

- [Baselines & branches](/concepts/baselines/) — which screenshot is expected
- [Builds & snapshots](/concepts/builds/) — build lifecycle
- [Review](/guides/review/) — comments, verdicts and what happens to builds nobody finishes
- [Labels](/concepts/labels/) — `persistent` label from git tags
- [Deployment — retention notes](/guides/deployment/) — `public_branch_regex` publishing
