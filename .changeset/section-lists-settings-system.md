---
"@storyshelf/app": minor
---

Changed: project settings and System use a section list; the sidebar code is removed

Project settings and the System page list their sections in a vertical `<nav>` under the page header, and below 880 px in a `<select>`. Labels is its own settings entry (`/settings/labels`). System splits into Overview (alerts and one tile per area), Server (`/admin/server`), Capture (`/admin/capture`, testing only), Git and AI usage; "Invite a user" stays in the header of every section, and the deep links (`/admin/public-origin/edit`, `/admin/invites/new`, `/admin/git/*`) are unchanged. The sidebar, its rail preference (`storyshelf_sidebar` cookie, `data-sidebar`) and its fold state are gone. Schema: none.
