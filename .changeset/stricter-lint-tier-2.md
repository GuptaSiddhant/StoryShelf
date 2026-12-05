---
"@storyshelf/ai": patch
"storyshelf": patch
"@storyshelf/core": patch
"create-storyshelf": patch
"@storyshelf/db": patch
"@storyshelf/runner": patch
---

Internal: no-unnecessary-condition is an error outside the app and core packages

Dead branches the types rule out are gone. Where a value really can be missing at runtime even though its type says otherwise (`spawnSync` without git, a Worker's numeric timer, a D1 binding missing from `env`, the DOM's nullable `body`/`head`, SQLite's `update` on a gone row), the check stays and the type was corrected at the boundary. No behavior change. `packages/core` source is clean too; core joins the rule once its tests are type-checked with the repo's compiler options.

Schema: none
