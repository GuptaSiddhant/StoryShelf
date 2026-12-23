---
"@storyshelf/common": patch
"@storyshelf/core": patch
"@storyshelf/db": patch
---

Security: broader log redaction and outbound address checks

Redaction covers JSON fields, `Authorization` headers, more provider signatures and token formats, and every field an error carries into the log. The outbound guard also refuses more special-use address ranges (site-local, local-use NAT64, Teredo, IPv4-compatible and translated IPv6, and `198.18.0.0/15`); list a host in `outbound.allowHosts` if it resolves to one. A Slack or Teams channel's URL is now checked when it is saved, as well as when it is used. The Vercel Postgres preset reports a failed start the way the other presets do.
