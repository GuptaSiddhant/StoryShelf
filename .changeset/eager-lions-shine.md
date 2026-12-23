---
"@storyshelf/core": patch
"@storyshelf/app": patch
---

Internal: admin page links come from `UrlBuilder`, plus small pre-launch test and CI tidy-ups

The rendered links are unchanged. `@storyshelf/core/test-helpers` gains `publicOriginOf` and
`TEST_ORIGIN`.
