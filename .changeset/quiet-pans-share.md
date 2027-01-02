---
"@storyshelf/app": patch
---

Fixed: published Storybook links keep globals and args, and slash variants no longer 404

In `trusted` and `sandboxed` hosting the landing page now passes a link's `globals` and `args` to the
framed story and keeps them in **Copy link**. `/projects/<slug>/storybook/` and
`/projects/<slug>/storybook/build/<id>` redirect to their canonical form with the query kept.
