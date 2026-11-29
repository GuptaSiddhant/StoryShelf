---
"@storyshelf/app": patch
"@storyshelf/core": patch
---

Changed: published Storybook files are compressed by default; set `publishedCompression: false` to turn it off.

Text files of a published build get brotli and gzip copies when publishing ends, and a client that sends `Accept-Encoding` receives them. A build published before this has no copies and is still served uncompressed, without `Content-Encoding`; the copies are deleted with their content by retention and purge. `Vary`, cache, sandbox and signed-route headers are unchanged.

Schema: none
