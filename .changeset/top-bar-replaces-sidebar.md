---
"@storyshelf/app": minor
"@storyshelf/core": minor
---

Changed: top navigation replaces the sidebar

A top bar now holds the logo, the project picker (All projects first, each project opens its Builds), the project's tabs (Builds with its number to review, Library, Activity, Settings), System for admins, a help menu (documentation, API reference, OpenAPI spec, keyboard shortcuts, what's new, report a problem) and the account menu, which also holds the theme. On phones the tabs scroll sideways under the bar and help moves into the account menu. Pages may use 1440 px instead of 1200 px. `BuildModel.countAwaitingReview` counts a project's builds in review with one query. The docs-site links live in one module, with a test that fails on a new literal. The sidebar code stays, unused, until the settings restructure (#1537).

Schema: none
