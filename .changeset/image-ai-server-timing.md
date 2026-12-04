---
"@storyshelf/core": minor
---

Added: the server image reads SHELF_AI_* and SHELF_SERVER_TIMING

`SHELF_SERVER_TIMING=true` turns on the `Server-Timing` header (`config.serverTiming`, off by default) for every instance `storyshelf-server` runs. The product image also builds AI insights from `SHELF_AI_MODEL` (default `claude-haiku-5-5`), `SHELF_AI_DAILY_TOKENS` (default 100000) and `SHELF_AI_CALLS_PER_PROJECT_PER_HOUR` (default 5): one `default` text-only profile, on only when the provider's own `ANTHROPIC_API_KEY` is set (it is only checked for presence, never read or logged). Code options win over the variables, and a bad value refuses startup naming the setting. `@storyshelf/core/config` exports `resolveAiSettings` and the `ai` section of the `OPERATOR_SETTINGS` registry.

Schema: none
