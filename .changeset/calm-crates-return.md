---
"@storyshelf/app": minor
---

Added: `storyshelf-server restore` puts a backup of SQLite and local storage back (#1248).

Stop the server, then run `storyshelf-server restore --from <file>`. It refuses while another process has
the database open, and it replaces existing data only with `--force`. The archive is unpacked and checked
beside the current data first; the old data is then moved aside, never deleted, and put back if a step
fails. It ends with the `check-storage` check. An archive from an older release is migrated at the next
start; one from a release more than one minor newer is refused. The backup guide now covers both commands,
with cron and systemd examples.
