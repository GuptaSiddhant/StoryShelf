# Storage

> Part of the [StoryShelf architecture spec](./README.md).

The local filesystem adapter is built into core as `@storyshelf/core/storage/local` (`createLocalStorage(dataDir)`, ADR 0049 amendment 2026-11-21). The S3, GCS and Azure adapters are subpaths of one package, `@storyshelf/storage` (`/s3`, `/gcs`, `/azure`), whose cloud SDKs are optional peers that only their own subpath loads; its `/local` subpath re-exports core's adapter. All implement `StorageAdapter`.

## Storage Layout

The layout below is what new installs write. The legacy paths, which are still read, are in their own block after it.

```
data/                                        # --data-dir flag (default: ./data); the storage adapter's root
  content/
    {sha256}                                 # published Storybook files, stored once by content; shared by every build and project; swept when no live build's manifest names them
  {projectId}/
    content/
      {sha256}.png                           # screenshots, stored by content; shared by snapshots and baselines; swept when unreferenced
    builds/
      {buildId}/
        storybook.zip                        # the upload; deleted once the build has a committed manifest (#850)
        storybook/
          manifest.json                      # path -> sha256 of the published Storybook; the files are read from content/{sha256}
        catalog.json                         # compact catalog of the build's index.json (entries: id, title, name, import path, type, tags)
        diffs/
          {storyId}/{mode}.png               # generated diff overlay (transient, TTL'd)
```

**Legacy layout** (read as a fallback, never written by new builds):

```
data/
  {projectId}/
    builds/
      {buildId}/
        screenshots/
          {storyId}/{mode}.png               # captured screenshots from before content addressing; non-chromium engines: {mode}~{browser}.png
        storybook/
          index.json                         # per-build copy of index.json, from builds published before the content store; read as a fallback when there is no manifest
          static/                            # per-build published files, as above
    baselines/
      {branch}/
        {storyId}/{mode}.png                 # baselines from before content addressing; the default branch is never TTL'd, feature branches are GC'd by branchTtlDays
```

**Design decisions:**

- **Local filesystem is the default.** One `docker run` to self-host. No cloud accounts needed.
- **Cloud adapters are drop-in alternatives.** S3-compatible (R2, MinIO, AWS S3, Spaces), Google Cloud Storage (GCS + emulator), and Azure Blob Storage (Azurite) — same `StorageAdapter` interface, four implementations.
- **No "container" abstraction.** Just paths. Storage adapter is `read/write/delete/exists/list` over a flat path namespace.
- **Content-addressed images.** Screenshots and published files are stored once by SHA-256. A baseline is a row that names a content hash, so approving a screenshot does not copy it.
- **Baselines are separate from builds.** A build's own objects live under `builds/{buildId}/` and are deleted when the build is purged. Baselines persist, and are released only through the retention lifecycle (see [Retention](./retention.md)).

## Backup archives

`storyshelf-server backup` (`packages/app/src/server-bin/backup/`) writes a SQLite file and local storage to one `.tar.gz`, from a live server. It finds them through the instance's own adapters: `PRAGMA database_list`, and `StorageAdapter.localDirectory`, which only an adapter whose objects are plain files sets. Entries, in order:

1. `manifest.json`: format and version, `complete`, the time, the release, the schema level (ADR 0053), and the sizes of both halves. It is a gzip member of fixed length, written as a placeholder and overwritten once the rest is in the file, so a reader learns everything from the first few kilobytes.
2. `database.sqlite`: a `VACUUM INTO` snapshot, taken before any object is read. `CONTENT_GRACE_MS` keeps the shared objects it names in storage meanwhile.
3. `storage/<key>`: every file below the top-level directories of the storage directory. **Every storage key therefore needs a top-level directory that does not start with a dot**: a loose file there is not part of a backup. The top-level entries that hold the database or the archives (`own-entries.ts`, by real path) are not storage either: `backup` leaves them out and `restore` never moves or replaces them.

`storyshelf-server restore` puts an archive back, and is built so that a failure leaves the old data in place:

- **The database must be closed.** Every server opens SQLite in WAL mode, and such a connection holds a shared lock for as long as it is open. Leaving WAL mode needs the file exclusively, so `PRAGMA journal_mode = DELETE` answers "busy" while another process has it open. `restore` then holds an exclusive transaction until it is done. Locks do not reach other hosts.
- **The archive is hostile input.** The reader accepts only regular files, named as above, and the exact counts and sizes of the manifest. It unpacks into `.storyshelf-restore-*` directories beside each half of the data, and then checks the database (`quick_check`, tables, schema level).
- **The swap is renames, undone in reverse on failure.** It moves top-level storage directories, never the storage directory itself (it may be a mount point). The old data goes to `.storyshelf-replaced-<time>`. Replacing the database is the last step and a single rename, so a server never finds a missing one.
- **A killed swap is marked** (`restore-marker.ts`). Before the first rename `restore` writes `.storyshelf-restoring-<database file>` beside the database and flushes it and its directory; it removes it only after the renames are flushed, or after every step was undone (a marker an earlier killed run left stays unless this run completes). While it is there, `app.lifecycle.setup()` (so `serve`, `migrate` and any `startServer` host), `purge`, `backup` and `invite` refuse, and `check-storage` and `doctor` say so. One `lstat`, SQLite file databases only; a marker that cannot be looked at counts as present.
- It ends with the `check-storage` check.
