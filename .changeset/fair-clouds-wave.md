---
"@storyshelf/app": patch
---

Internal: the Fly demo reads storyshelf.server.jsonc (#1088)

No package changes: this patch release carries the Fly demo fix to `storyshelf.fly.dev`, which deploys only from a release tag. The demo reads every non-secret setting from `apps/fly-app/storyshelf.server.jsonc`, and CI boots its image the way Fly runs it.
