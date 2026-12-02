---
"@storyshelf/app": patch
---

Added: servers advertise their API through /.well-known/api-catalog and Link headers

`GET /.well-known/api-catalog` (RFC 9727) lists the OpenAPI document, the API guide and the health endpoint, with absolute links only from a confirmed public origin. HTML pages carry a matching `Link` header.

Schema: none
