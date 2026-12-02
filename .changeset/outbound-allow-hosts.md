---
"@storyshelf/common": minor
"@storyshelf/core": minor
"@storyshelf/app": minor
---

Added: SHELF_OUTBOUND_ALLOW_HOSTS lets an operator reach private hosts such as a self-hosted GitLab

`SHELF_OUTBOUND_ALLOW_HOSTS` (comma-separated exact hosts or `host:port`) and `SHELF_OUTBOUND_ALLOW_HTTP` (`true`/`false`) feed `config.outbound` for every instance `storyshelf-server` runs, so the Docker image, the Fly app and scaffolded servers can reach a private GitLab, Jira or chat server without code. An explicit `config.outbound` in code options wins. `serve` logs the effective list once, as host names only.

Entries are parsed strictly: a wildcard, scheme, path, credential or CIDR range refuses startup, naming the entry. Cloud metadata hosts (`169.254.0.0/16`, `fd00:ec2::254`, `100.100.100.200`, `metadata.google.internal`) are refused even when listed, and redirects are still checked on every hop.

Plain `http` now needs both settings: `allowHttp` applies only to allow-listed hosts, and an allow-listed host stays on `https` until `allowHttp` is `true`. Before, `allowHttp` alone allowed `http` for every host, and listing a host alone allowed `http` for it.

Schema: none
