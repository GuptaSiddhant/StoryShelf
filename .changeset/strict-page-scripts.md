---
"@storyshelf/app": patch
---

Security: portal pages run only their own scripts, under a strict nonce-based policy

Every HTML page of the portal now sends `Content-Security-Policy: script-src 'nonce-…' 'strict-dynamic'; object-src 'none'; base-uri 'none'` with a nonce minted for that response, beside the existing `frame-ancestors`. The Storybook viewer and its Preparing page send the script part too; published Storybook files keep their own headers. HTMX no longer evaluates code from attributes, sends requests only to the portal's own origin, and drops any script in a swapped answer that lacks that answer's nonce. Back after an in-page step now loads the page again instead of restoring a copy from `localStorage`. A script that a reverse proxy injects into a portal page is now refused, and a proxy must not cache portal HTML, because a cached page reuses its nonce.
