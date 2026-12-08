---
"@storyshelf/core": patch
"@storyshelf/app": patch
---

Fixed: the retention sweep reads builds a page at a time, so it no longer runs out of heap (#1636)

The scheduled sweep loaded whole `builds` rows, including their large JSON columns, with no limit: branch GC, the build purge's candidate, latest-per-branch and skipped-build lookups, the pending-build rule and the live-manifest scan each read every build of a project. On a database with a few hundred builds that ran a 384 MB heap out an hour after boot, on every boot. Each of those reads now pages by `id` with a limit and reads only the columns it needs, as do the screenshot sweep, the finished-job purge and the per-build row removals. The sweep also logs the start of each stage and walks projects one at a time. The Fly demo's heap cap moves from 384 to 700 MB as headroom.

Schema: none
