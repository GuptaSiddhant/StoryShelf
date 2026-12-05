---
"@storyshelf/app": minor
"@storyshelf/core": minor
---

Added: System → Storage tab shows recorded storage per project and what retention would remove

A site admin sees the recorded size of the live published Storybooks (once per shared blob, never listing the bucket), row counts for builds, baselines and snapshots, the ten heaviest projects with a paged list of all, and a Retention card: what the next purge would remove (the purge's own selection), the last purge run and builds being deleted. Sizes that were never recorded show as "not measured"; screenshots are not weighed, because their sizes are not recorded. The Overview gains a Storage tile. Closes #1522 and #1209.

Schema: none (no column added; the last purge run is a `site_settings` row)
