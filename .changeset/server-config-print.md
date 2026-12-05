---
"@storyshelf/app": minor
---

Added: `storyshelf-server config print` shows the effective server configuration and each source

Prints every server setting with where its value comes from (`file`, `env` or `default`). Secrets show only as `set`/`unset` and URLs as their origin. It reads `storyshelf.server.jsonc` (ADR 0056) and loads no instance module, so it never migrates.
