---
"@storyshelf/core": patch
"@storyshelf/app": patch
---

Internal: load and validate `storyshelf.server.jsonc`; doctor checks it, factories receive it

`loadServerConfig` finds the file (`SHELF_SERVER_CONFIG_JSON`, `SHELF_SERVER_CONFIG`, the image path, then beside `package.json`), parses JSONC and refuses unknown keys, wrong types, secrets, credential-bearing URLs and keys also set in the environment, naming key paths only. `storyshelf-server` validates it before every command, `doctor` reports it, and `defineShelfInstance` factories receive it as a second argument. With no file nothing changes (ADR 0056, task 2).
