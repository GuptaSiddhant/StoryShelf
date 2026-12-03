---
"@storyshelf/common": minor
"@storyshelf/app": minor
---

Breaking: outbound.allowHttp now applies only to allow-listed hosts

`config.outbound.allowHttp` (and the new `SHELF_OUTBOUND_ALLOW_HTTP`) used to allow plain `http` for every project-set URL. It now allows `http` only for the hosts in `outbound.allowHosts` (`SHELF_OUTBOUND_ALLOW_HOSTS`); on its own it opens nothing, and a listed host stays on `https` until `allowHttp` is `true`. `storyshelf-server serve` warns at boot when `allowHttp` is on and no host is listed.

Migration: if a webhook, chat or git host URL uses plain `http`, add its exact host (or `host:port`) to `outbound.allowHosts` or `SHELF_OUTBOUND_ALLOW_HOSTS`, and keep `allowHttp: true` (`SHELF_OUTBOUND_ALLOW_HTTP=true`). Listing a host also lets it resolve to a private address; cloud metadata hosts stay refused.

Schema: none
