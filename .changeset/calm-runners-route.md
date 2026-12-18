---
"@storyshelf/core": patch
"@storyshelf/runner": patch
---

Security: route local capture-browser traffic through the outbound guard

A local capture browser now sends its traffic through a proxy inside the runner. The build's own files load directly from the runner's loopback server. A plain `http` request is fetched through the outbound guard; an `https` or `wss` connection is tunnelled only to an address the guard accepted (public, or a host in `outbound.allowHosts`), and is never decrypted. Anything refused is blocked, whether a page, a service worker or a WebSocket asked for it; public fonts and images still load and the browser keeps its HTTP cache. Remote browsers are unchanged. `@storyshelf/core/utils` now exports `guardedFetch` and the `OutboundResolver` type. The deployment guide recommends network isolation for the capture worker.
