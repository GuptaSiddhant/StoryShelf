# ADR 0055: Shelf-Wide Defaults for New Projects

## Status

Accepted (2026-12-04, owner; issue #1531). The owner asked for shelf-wide defaults on 2026-12-02,
asked for this ADR before any code, and accepted it on 2026-12-04. Under ADR 0056 the server-side
viewport fallback of decision 6 becomes a config-file setting; that changes where it is set, not
its meaning here.

## Context

Every project carries its own capture and review settings, as columns of `projects`. A shelf admin
who runs many projects has no way to say "new projects use these thresholds and browsers". Each
project admin has to find and change the same settings by hand, and nobody can see which projects
differ.

Facts read in the code on 2026-12-02:

- **Defaults live in the DDL.** Most settings are `NOT NULL` columns with a database default:
  - `pixel_threshold 0.1`, `max_diff_ratio 0.01`;
  - `execute_play 0`, `play_timeout_ms 10000`;
  - `run_a11y 1`, `run_tests 0`, `switch_stories 0`, `detect_unstable 1`;
  - `browser 'chromium'`;
  - `review_enabled 1`, `review_approvals 1`, `require_verified_default 1`;
  - `cancel_superseded 1`.

  These live in core's neutral `projects` table (`packages/core/src/db/tables/project.ts`), from which every dialect's DDL is generated.

- **Some settings are nullable, meaning "use the server's value":**
  - `viewports`, `browsers`, `modes_allowlist`;
  - `storybook_url_ttl_seconds`, `public_branch_regex`.

  The server-wide `viewports` code option, and `SHELF_DEFAULT_VIEWPORTS` from #1529, fill a null
  `viewports` at capture time.

- **`ProjectModel.create` writes a setting only when the caller passes one**
  (`packages/core/src/models/project.ts`). Otherwise the database default applies. Projects are
  created from the UI, the API and the CLI (`storyshelf create`), all through that one method.
- **Settings are read in many places:**
  - the capture pipeline and the diff;
  - review and build state;
  - the settings pages and the API.

  They read the project row directly.

## Decision

### 1. Copy on create, never inherit

Shelf defaults are **copied into a project when it is created**. Afterwards the project owns its
values, and a later change to the defaults does not touch existing projects.

Inheritance was rejected:

- It would make each setting nullable with "inherit" semantics, which means a contract step for
  every `NOT NULL` column (ADR 0053).
- Every reader listed above would change.
- Changing a default would silently change the gate of every project that inherits it. That
  directly undermines "a result accurately reports what was compared".

### 2. One row, one JSON document

A new table `shelf_defaults` holds a single row: `id`, `settings` (JSON text), `updated_at`,
`updated_by` (user id). It is an expand step: a new table, created in every dialect's DDL, Drizzle
schema and migration, plus the core row type (ADR 0041 until its neutral tables land).

- `settings` is validated by one zod schema in core, `ShelfDefaultsSchema`. It is the **same
  schema** the project settings forms use for these fields, so a default can never hold a value a
  project would refuse.
- Adding a field later needs no DDL change: it is a schema change in code.
- An unknown key in stored JSON is ignored, with a warning in the log. A key that fails validation
  is dropped and logged, never applied.

### 3. Which settings

Copied:

- **Thresholds:** `pixel_threshold`, `max_diff_ratio`.
- **Targets:** `browsers`, `viewports`, `modes_allowlist`.
- **Capture:** `run_a11y`, `run_tests`, `execute_play`, `play_timeout_ms`, `detect_unstable`,
  `cancel_superseded`.
- **Review:** `review_enabled`, `review_approvals`, `require_verified_default`.
- **Hosting:** `storybook_url_ttl_seconds`.

Never copied:

- **Identity:** name, slug, repository, default branch, public branch pattern.
- **Access and channels:** members, groups, tokens, notification channels, webhooks, git links,
  design links, component owners.
- **AI:** `ai_profile`.
- **Gated features:** `switch_stories`, while ADR 0052's gate is open.

A copied target must pass `runnerTargets()` / `assertTargetsSelectable()` at create time. If the
runner no longer offers a target, creation fails with a clear message naming the default. It never
saves a target that can't be captured.

### 4. Order of precedence at create

Highest first:

1. An explicit value in the create request (UI form, API body, CLI flag).
2. The shelf default, if one is set for that setting.
3. The database default.

`ProjectModel.create` takes the defaults as an argument from the caller (the store reads them once
per request). The model never reads the table itself, so tests and scripts stay explicit.

### 5. Where it is edited and shown

- **Editing:** a **Defaults** tab in the admin restructure (`/admin/defaults`, class `hosting`;
  #1520). Only shelf admins can edit it.
  - Each setting shows "not set" (the database default applies) or its value.
  - The form posts with a CSRF token (`CSRF_PATHS`). The admin can clear a setting back to "not
    set".
  - Testing-only settings are hidden while `testing` is off.
- **Comparing:** project settings show a small "differs from shelf default" marker next to each
  copied setting whose value differs.
  - It is informational only, with a link to the Defaults tab for shelf admins.
  - No "reset to default" button in this ADR.
- **Previewing:** the Defaults tab shows how many projects differ for each setting. It is a count,
  computed on view.
- **API:** `GET` and `PUT /api/v1/admin/defaults`, class `hosting`, shelf admin only, so the
  defaults can be managed as code.

### 6. Relation to server configuration

`viewports` (code) and `SHELF_DEFAULT_VIEWPORTS` (#1529) stay what they are: the **capture-time
fallback** for a project whose `viewports` is null. A shelf default for `viewports` is copied into
a new project, so that project's value is no longer null and the fallback stops applying to it.
The Defaults tab says so next to the field.

No defaults come from environment variables. Defaults are data that shelf admins edit, not
deployment configuration.

### 7. Existing projects

Accepting this ADR changes no existing project. Applying defaults to existing projects in bulk is
out of scope. If it is wanted later, it is a separate action with a preview and an explicit
confirmation, and needs its own decision.

## Consequences

- One new table and one schema. There are no new columns on `projects`, and readers of project
  settings are untouched.
- New projects start consistent; existing projects keep exactly what they gate on today.
- A shelf admin can see drift (the counts per setting) but cannot force alignment. That is
  deliberate, until a bulk action is decided.
- The changeset carries a `Schema:` line (expand: new table `shelf_defaults`).
- Backup and restore, and the portability work (ADR 0037), must include the new table.

## Alternatives considered

| Option                                        | Why not                                                                                                                               |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Inherit, with nullable project columns        | A contract step per column, every reader changes, and a default change moves gates silently.                                          |
| Project templates (copy from a named project) | More UI and more questions (which project, what if it is deleted). Shelf defaults cover the asked need. Templates can be added later. |
| Defaults from `SHELF_*` settings              | Defaults are admin-edited data, not deployment config. A restart to change them is the wrong shape.                                   |
| One column per setting in a new table         | A DDL change in every dialect for each new setting. The JSON document is validated in code instead.                                   |

## References

- Issue #1531. The admin restructure is #1520; `SHELF_DEFAULT_VIEWPORTS` is #1529.
- ADR 0037 (portability), ADR 0041 (schema source of truth), ADR 0052 (story switching),
  ADR 0053 (migrations).
