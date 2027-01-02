---
"@storyshelf/app": patch
---

Fixed: the server refuses to start on a restore that was killed while it swapped the data.

`storyshelf-server restore` marks the database with `.storyshelf-restoring-<database file>` while it
moves data. If the process is killed then, `serve`, `migrate`, `purge`, `backup` and `invite` refuse
until `restore --force` finishes the job, or you go back by hand and delete the file. See the backup
guide.
