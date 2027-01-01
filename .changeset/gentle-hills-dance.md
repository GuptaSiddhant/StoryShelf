---
"@storyshelf/app": patch
---

Fixed: shared Storybook links open their story in every hosting mode (#360).

In the `trusted` and `sandboxed` modes a `?path=/story/<id>` link to a project, label or build Storybook
page opened the first story. The page now frames the linked one. A short link without its trailing slash
(`/_/<id>?…`) no longer drops its query, and `?storyId=` or `?id=` on a short link is mapped to the
`?path=` Storybook reads. Mapping also keeps other parameters, such as `globals`, and story ids with
non-ASCII letters (`größe--default`) now open too.
