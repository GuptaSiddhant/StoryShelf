---
"@storyshelf/mcp": patch
"@storyshelf/core": patch
---

Fixed: `storyshelf-mcp` names `SHELF_URL`, `--url` and `init` when no URL is set; a11y findings log at info

Without `SHELF_URL` the bin already exited 1 at once; its one stderr line now also points to `storyshelf-mcp init`, so a client that shows only the server's stderr tells the person what to set. Accessibility findings are informational, so the server logger records them at `info` instead of `warn`; the attempt log keeps `warn` for them because the triage insight reads `warn` and `error` lines as evidence.

Schema: none
