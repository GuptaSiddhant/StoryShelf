---
"@storyshelf/core": minor
"@storyshelf/db": minor
"@storyshelf/app": minor
---

Internal: shelf_defaults table, defaults model and create-time precedence for new projects (#1577)

Groundwork for shelf-wide defaults (ADR 0055): the `shelf_defaults` table (one row of validated JSON), `ShelfDefaultsSchema` and `ShelfDefaultsModel` in core, and `ProjectModel.create(input, { defaults, offeredTargets })`, which applies explicit value, then shelf default, then database default. The project settings' field schemas moved to `@storyshelf/core/models` and the API schemas import them. Nothing reads or writes the defaults yet, so no behaviour changes.

Schema: expand, new table shelf_defaults
