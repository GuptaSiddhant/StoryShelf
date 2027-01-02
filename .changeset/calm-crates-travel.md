---
"@storyshelf/app": minor
"@storyshelf/core": minor
---

Added: `storyshelf-server backup` writes SQLite and local storage to one archive while the server runs (#1248).

`storyshelf-server backup --out <file or directory>` takes a consistent snapshot of the database, then the
stored objects, and writes a `.tar.gz` that only its owner can read. `--keep <n>` keeps the newest `n`
archives in the directory and deletes only older ones it wrote itself. The paths come from the instance's
configuration; a deployment on another database or on cloud storage is refused with a pointer to the guide.
The archive holds password hashes, sessions and encrypted credentials, and never `SHELF_SECRET`.

`StorageAdapter` has a new optional `localDirectory`, which `createLocalStorage` sets. The command that
restores an archive follows separately.
