---
"@storyshelf/core": minor
---

Changed: refuse a publicBaseUrl that has a path, with the fix named

`config.publicBaseUrl` (`SHELF_PUBLIC_BASE_URL`) must be an origin. A value with a path, query or
fragment, such as `https://host.example.com/storyshelf`, now stops boot with an error that names the
origin to use instead. StoryShelf is served at the root of its host, so the path used to produce links
that missed. Path-prefix hosting is not supported.

Schema: none
