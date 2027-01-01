---
"@storyshelf/app": minor
"@storyshelf/common": minor
"@storyshelf/core": minor
"@storyshelf/mcp": minor
"storyshelf": minor
---

Breaking: old variable names from before 0.15.0 are now ignored instead of refusing boot (#1702).

0.15.0 renamed StoryShelf's variables to `SHELF_*`, and until now the server, the CLI and the MCP
server refused to start while an old name (`SECRET`, `DATA_DIR`, `LOG_LEVEL`, `STORYSHELF_TOKEN`, …)
was set. That guard was temporary and is gone: an old name is ignored and the setting takes its
default. Check your environment against the table in the upgrading guide before you upgrade.
`SHELF_ALLOW_OLD_NAMES` does nothing now.

`@storyshelf/common/settings` and `@storyshelf/core/config` no longer export `RENAMED_SETTINGS`,
`refuseRenamedSettings`, `renamedSettingsIn`, `RenamedSettingError`, `RenamedSetting`,
`SettingRename`, `ALLOW_OLD_NAMES_ENV`, `OLD_NAMES_ALLOWED_MESSAGE` or `oldNamesAllowedFields`.

Settings that moved to `storyshelf.server.jsonc` still refuse boot.
