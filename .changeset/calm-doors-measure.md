---
"@storyshelf/app": patch
---

Security: one request body limit for every route.

A request over its route's limit is answered `413` with `Request body too large`: 1 MiB for forms,
pages and most API calls, 32 MiB for the CLI's build reports, and `maxUploadBytes` (at most 512 MiB,
at least 17 MiB) for one `/content` request. The zip upload and the baseline import keep their own
limits. Routes with a higher limit check access before they read the body. A single file over the `/content` limit is uploaded with `storyshelf upload --zip`.
