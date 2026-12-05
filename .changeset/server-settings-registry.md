---
"@storyshelf/core": patch
---

Internal: one registry of every server setting, with the config file's generated JSON Schema

ADR 0056, task 1 (#1572): `@storyshelf/core/config` exports `SERVER_SETTINGS` (key path, zod schema,
default, docs text, secret flag and today's environment names), `SERVER_SECRETS`, `SETTING_KINDS` and
`serverConfigJsonSchema()`. `OPERATOR_SETTINGS` is now a view of it and the image takes its setting
names from it. No behavior changes: every environment name works as before.
