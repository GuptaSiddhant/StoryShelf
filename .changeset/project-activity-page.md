---
"@storyshelf/app": minor
"@storyshelf/core": minor
---

Added: project Activity page with capture time, unstable stories and baseline coverage

The project's Activity tab now opens its own page (still at `/projects/:slug/jobs`) instead of sending you to Settings → Insights. The live queue and recent builds stay on top, followed by the capture time of the last 30 default-branch builds (median, latest and a sparkline), the ten stories that changed or rendered differently most often, and the stories with no default-branch baseline plus branches whose baselines are over 30 days old. The jobs list leaves the Insights tab. The project health panel is now collapsible: open when there is a digest to read, collapsed otherwise, and its refresh while a digest is being written only runs while it is open. Core gains the read-only `ProjectActivityModel`.

Schema: none (reads existing builds, snapshots, capture attempts and baselines)
