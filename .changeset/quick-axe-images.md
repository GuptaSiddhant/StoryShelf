---
"@storyshelf/app": patch
"@storyshelf/core": patch
"@storyshelf/runner": patch
---

Fixed: review page reads baselines once, axe skips iframe waits, snapshot images cache a year

The review page loads the build's baselines in one query instead of one per snapshot. axe no longer waits about 500 ms on every story with an iframe (`iframes: false` by default; `parameters.a11y.options.iframes` still overrides it), and the findings are unchanged. The projects overview and library read only the snapshot columns they show. A snapshot's screenshot is served `private, max-age=31536000, immutable`, since it is stored by content hash; diff overlays keep the one-hour header because a re-diff rewrites them in place.

Schema: none
