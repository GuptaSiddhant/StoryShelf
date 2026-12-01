---
"@storyshelf/auth": patch
---

Fixed: `npm install` of a scaffolded server no longer hangs on Node 24.23 (npm 11.21)

`@storyshelf/auth` now pins `@better-auth/core` to the same exact version as `better-auth` and its
plugins. The plugins take core as a `^` peer, so npm installed the newest core beside the pinned
`better-auth`; the two asked for different exact `better-call` versions and npm 11.21 looped
forever resolving them. The install now holds one core and one `better-call`.

Schema: none
