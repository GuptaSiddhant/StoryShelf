---
"@storyshelf/core": patch
"@storyshelf/db": patch
"@storyshelf/app": patch
---

Fixed: link projects to git connections declared in configuration

A project could not be linked to a connection from `SHELF_GITLAB_*`, `SHELF_GITHUB_APP_*`, `SHELF_GIT_CONFIG_FILE` or code options: the link answered `FOREIGN KEY constraint failed`, because a configured connection has no row. The link model now checks the connection (configured or stored) instead of the database, and removing a stored connection that still has links is refused with a message instead of failing.

Schema: drops the foreign key `git_repository_links.connection_id` → `git_connections(id)` in SQLite (the table is rebuilt at start-up, keeping its rows), PostgreSQL and MySQL.
