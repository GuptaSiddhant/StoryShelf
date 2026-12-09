---
"@storyshelf/affected": patch
"@storyshelf/ai": patch
"@storyshelf/app": patch
"@storyshelf/auth": patch
"@storyshelf/common": patch
"@storyshelf/core": patch
"@storyshelf/db": patch
"@storyshelf/mcp": patch
"@storyshelf/observability": patch
"@storyshelf/runner": patch
"@storyshelf/storage": patch
"@storyshelf/storybook-addon": patch
"create-storyshelf": patch
"storyshelf": patch
---

Changed: Breadcrumbs show only where they add a level, directly above the page title

The trail is no longer a floating row under the top bar. It is a small line above the page's heading, aligned with it in every layout, and it has no leading `›`. A page one level under a project tab (Settings, Library, Builds, Activity) no longer repeats the tab's name; deeper pages and System and Profile pages keep their trail (#1643).
