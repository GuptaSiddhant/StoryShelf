---
"@storyshelf/auth": patch
"@storyshelf/cli": patch
"@storyshelf/common": patch
"@storyshelf/core": patch
"@storyshelf/db": patch
"@storyshelf/runner": patch
"@storyshelf/storage": patch
---

Internal: stricter lint tier 1 outside the app package

Exhaustive switches, `Error`-only throws, named capture groups, `import type` instead of `import()` types, complexity at most 15 and block depth at most 3 are errors in every package but `app`. Fixes are mechanical helper extractions and rewrites; no behavior change.

Schema: none
