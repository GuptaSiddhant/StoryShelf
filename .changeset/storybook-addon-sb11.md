---
"@storyshelf/storybook-addon": patch
---

Added: supports Storybook 11

The peer range now includes `^11.0.0`, so a Storybook 11 project installs the addon without an `ERESOLVE`. The sidebar label accepts Storybook 11's `api` and `context` arguments, and the addon sets `sidebar.renderAriaLabel` so a screen reader hears the badges (for example "Button / Primary, changed").

Schema: none
