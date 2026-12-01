---
"@storyshelf/app": patch
"@storyshelf/core": patch
---

Added: capture attempt pages with a terminal-style, linkable log, and a lighter review page

A build now has an attempts list, one page per attempt (level filter, `#L42` line anchors, the last 2,000 lines) and a plain-text `log.txt`. The review page no longer loads every attempt's log; it shows the latest attempt's summary and links to the attempt pages.

Schema: none
