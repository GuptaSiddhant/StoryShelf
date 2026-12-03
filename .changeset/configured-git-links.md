---
"@storyshelf/core": minor
"@storyshelf/db": minor
"@storyshelf/app": minor
---

Breaking: stop all instances to upgrade; links to env-configured git connections now work

Fixed: a project could not be linked to a git connection declared in configuration (`SHELF_GITLAB_*`, `SHELF_GITHUB_APP_*`, `SHELF_GIT_CONFIG_FILE` or code options); the link answered `FOREIGN KEY constraint failed` because a configured connection has no row. The link model now checks the connection (configured or stored) instead of the database, and removing a stored connection that still has links is refused with a message instead of failing.

Upgrade: dropping the foreign key is a contract step, so the upgrade is stop-the-world. Stop every instance, let one run the migration (SQLite rebuilds `git_repository_links`, keeping its rows; PostgreSQL and MySQL drop the constraint), then start the others. Do not run the previous release against the migrated database.

Schema: drop git_repository_links.connection_id foreign key to git_connections (all dialects)
