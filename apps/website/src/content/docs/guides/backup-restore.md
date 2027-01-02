---
title: Back up and restore
description: Back up the database and storage of a StoryShelf deployment, restore them together, and check that no blob is missing.
---

A deployment has two halves: the **database** (rows) and **storage** (screenshots and published Storybook files). Restoring one without the other breaks builds and baselines, so back up and restore both, in the order below. (Baselines alone can also move as a zip; see [Baseline portability](/guides/portability/).)

## SQLite and local storage

This is the default setup: the Docker image, and a server from `npm create storyshelf` with SQLite and the local filesystem. Two commands cover it. Run them where the server runs, with its configuration and as the same user, so the server can read the files they write.

For Postgres, MySQL or cloud storage, both commands refuse and point here: see [Other databases and storage](#other-databases-and-storage).

### Back up

```sh
storyshelf-server backup --out /backups --keep 7
```

It writes one `.tar.gz` with a consistent copy of the database and every stored file. The server keeps running.

- **`--out`** is an existing directory, where the file gets a name with the time in it, or the path of a new file. An existing file is never overwritten, and the archive appears only once it is complete. The directory needs free space for the database as well as the archive.
- **`--keep 7`** keeps the seven newest archives in that directory. It deletes older ones only after the new one is complete, and only archives `backup` wrote under their original names. Give each instance a directory of its own.
- **Not in the archive:** `SHELF_SECRET`, your `storyshelf.server.jsonc`, `.env`, and anything else you keep in the data directory. The command names what it left out.
- **Keep other directories out of the data directory.** One that no project owns, such as an old archive directory, is archived too, and the command names it. Only the directory `--out` points into and the one that holds the database are left out.
- **Back up at another time than a purge.** A purge, or someone deleting a build, can remove files while the backup runs. That build may then be incomplete in the archive, and the command can't always tell. The server's own purge and branch cleanup run once a day, first about an hour after it starts. If you run `storyshelf-server purge` from cron, leave time between the two.

:::caution[An archive is as sensitive as the server]
It holds password hashes, sessions and encrypted credentials. Only its owner can read the file (`0600`): keep it that way wherever you copy it. Store `SHELF_SECRET` somewhere else, and do keep it: without the same secret, the stored credentials in a restored database can't be read.
:::

An archive on the same disk as the data is lost with it. Copy it to another machine.

### Every night

With cron, as the user that runs the server:

```sh
15 3 * * * cd /srv/storyshelf && npx storyshelf-server backup --out /backups --keep 7
```

In Docker, mount a directory the image's user (uid 1000) can write, for example `-v /srv/backups:/backups`, and run the command in the container:

```sh
15 3 * * * docker exec storyshelf storyshelf-server backup --out /backups --keep 7
```

Or with a systemd timer:

```ini
# /etc/systemd/system/storyshelf-backup.service
[Service]
Type=oneshot
User=storyshelf
WorkingDirectory=/srv/storyshelf
ExecStart=/usr/bin/npx storyshelf-server backup --out /backups --keep 7
```

```ini
# /etc/systemd/system/storyshelf-backup.timer
[Timer]
OnCalendar=*-*-* 03:15
Persistent=true

[Install]
WantedBy=timers.target
```

Turn it on with `systemctl enable --now storyshelf-backup.timer`. The command exits non-zero when it fails, so let cron or systemd tell you.

### Restore

Stop the server, then:

```sh
storyshelf-server restore --from /backups/storyshelf-backup-20270102T031500123Z.tar.gz
```

In Docker, run it in a new container with the same volume and settings. With a Compose file:

```sh
docker compose stop storyshelf
docker compose run --rm -v /srv/backups:/backups storyshelf \
  storyshelf-server restore --from /backups/storyshelf-backup-20270102T031500123Z.tar.gz --force
docker compose start storyshelf
```

- **It checks everything first.** The archive is unpacked beside the current data and compared with its own manifest. Only then is anything replaced. If a step fails, the current data stays, or is put back. You need free space for both copies.
- **`--force`** replaces an instance that already has data. Without it, `restore` only fills an empty one. The old data is moved to a directory named `.storyshelf-replaced-<time>`, and the command prints where. Delete it once you have checked the result.
- **It refuses while a server has the database open.** It can't see a server on another host that uses the same disk over the network: stop that one yourself.
- **Versions:** an archive from an older release is fine, but `restore` does not migrate it: `storyshelf-server migrate` does, and so does `serve` when it starts. An archive from a release more than one minor version newer is refused.
- **Accounts, sessions and API tokens come back as they were at the backup.** Anything you revoked or removed since then works again, and you must revoke it again.
- **At the end** it runs the [consistency check](#check-consistency), and exits non-zero when files are missing. An older database may need the migration first; the command then says so.

If the database file is damaged, `restore` can't tell whether a server uses it and stops. With the server stopped, move `shelf.db`, `shelf.db-wal` and `shelf.db-shm` away yourself, and run it again with `--force`.

#### If a restore is killed

An error or Ctrl-C undoes everything. A power cut or `kill -9` can't. While the archive is being unpacked, that changes nothing. In the short moment when data is swapped, it leaves a mix of old and new. The server then refuses to start, because `.storyshelf-restoring-shelf.db` is still beside the database.

- **To finish the restore:** run the same command again with `--force`.
- **To go back instead:** look in `.storyshelf-replaced-<time>` in the data directory (and beside the database, if that is in another directory). For each directory in it, delete the one with the same name beside it, if there is one, and move the old one back. If `shelf.db` is in there and the restored one is already in place, move it back too. Then delete `.storyshelf-restoring-shelf.db`.

Nothing is lost either way: the old data is in its place or in `.storyshelf-replaced-<time>` (in two of them after a second run). When all is well, delete leftover `.storyshelf-restore-*` and `.storyshelf-backup-*` directories. They hold copies of your data.

## Other databases and storage

### Back up the database

- **Postgres:** `pg_dump --format=custom "$DATABASE_URL" > shelf.dump`
- **MySQL:** `mysqldump --single-transaction shelf > shelf.sql`
- **SQLite**, when only storage is elsewhere: `sqlite3 shelf.db "VACUUM INTO 'backup.db'"` writes a consistent copy while the server runs. Or replicate continuously with Litestream.

### Back up storage

- **Local storage:** sync the data directory (`rsync -a`, or a volume snapshot).
- **Cloud storage (S3, Azure Blob, GCS):** turn on bucket versioning or cross-region replication.

### Order: database first, then storage

Take the database backup first, then the storage backup. Storage then holds everything the database rows name, and possibly a few extra blobs. Retention makes that safe: a shared blob is only collected after nothing has used it for `CONTENT_GRACE_MS` (7 days), so a blob the database backup references is still in storage when you copy it later. The reverse order can capture rows whose blobs were never copied.

### Restore by hand

1. Stop the server.
2. Restore the database from its backup.
3. Restore storage from its backup (or its replica/version).
4. Start the server.
5. Run the check below.

## Check consistency

```sh
storyshelf-server check-storage   # in the instance project, with its environment
```

The check is read-only. It walks published manifests, baselines and snapshots, reports builds with blobs that storage lacks, baselines whose image (or kept previous image) is gone and snapshot images (current, baseline copy and diff) of `available` builds that storage lacks, and counts blobs nothing references. Output names build ids and counts only. It exits non-zero when something is missing. Add `--sample 50` to check only the newest 50 builds on a large instance (the unreferenced count is skipped then).

Unreferenced blobs are not an error; retention collects them after the grace period. Re-run [`storyshelf-server purge`](/guides/cli/server/) only on a healthy instance, never to "fix" a restore.
