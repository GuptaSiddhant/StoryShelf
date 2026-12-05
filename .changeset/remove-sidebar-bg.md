---
"@storyshelf/core": minor
"@storyshelf/app": minor
---

Breaking: remove the sidebarBg theme option (the sidebar is gone)

`lightTheme.sidebarBg` and `darkTheme.sidebarBg` are removed from the theme types, the brand packs and the `--sidebar-bg` token. The theme schema is now strict, so a config that still sets `sidebarBg` fails validation naming the key; delete the line. Nothing is persisted in the database.
