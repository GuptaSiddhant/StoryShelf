---
"@storyshelf/core": minor
---

Breaking: a publicBaseUrl with a path, query or fragment now stops boot, naming the origin to use

`config.publicBaseUrl` (`SHELF_PUBLIC_BASE_URL`) must be an origin. A value with a path, query or
fragment, such as `https://host.example.com/storyshelf`, now stops boot with an error that names the
origin to use instead. StoryShelf is served at the root of its host, so the path used to produce links
that missed. Path-prefix hosting is not supported. Before upgrading, set `publicBaseUrl` to the bare origin (for example `https://host.example.com`) and route the whole host, or a subdomain, to StoryShelf.

Schema: none
