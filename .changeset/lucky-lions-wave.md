---
"@storyshelf/core": patch
---

Fixed: an uploaded Storybook zip with an unsafe or repeated entry name is refused with 422 (#1653)

The streaming extractor now applies the same entry-name rules as the manifest materializer and the
published-file routes: a backslash, NUL, empty, `.` or `..` segment, a duplicate name, or a file
where the archive already holds a directory refuses the zip as invalid. Such a zip used to fail the
build without the 422 and the failure announcement, or publish files that could never be served.
