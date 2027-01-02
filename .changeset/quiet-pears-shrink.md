---
"@storyshelf/app": patch
"storyshelf": patch
---

Changed: the CLI's default upload compresses text files, so a first upload sends far fewer bytes.

`/dedup` now lists the encodings `/content` accepts, and the CLI gzips each text file that shrinks.
The server stores the original bytes, so nothing else changes. A newer CLI sends plain files to an
older server, and an older CLI works unchanged with a newer server.
