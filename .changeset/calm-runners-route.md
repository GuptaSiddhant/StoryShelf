---
"@storyshelf/app": patch
"@storyshelf/common": patch
"@storyshelf/core": patch
"@storyshelf/runner": patch
---

Security: route local capture-browser traffic through the outbound guard

A local capture browser now sends its traffic through a proxy inside the runner. The build's own files load directly from the runner's loopback server. A plain `http` request is fetched through the outbound guard; an `https` or `wss` connection is tunnelled only to an address the guard accepted (public, or a host in `outbound.allowHosts`), and is never decrypted. Anything refused is blocked, whether a page, a service worker or a WebSocket asked for it; public fonts and images still load and the browser keeps its HTTP cache. Chromium, Firefox and WebKit all send loopback requests through the proxy, and Chromium and Firefox keep WebRTC on it (WebKit's WebRTC UDP is not routed; the deployment guide covers it). A forked capture worker receives the server's `outbound` policy before its first job. A guarded request body is limited to 8 MiB. A guarded redirect that turns a request into a `GET` now drops the body headers too. Remote browsers are unchanged. `@storyshelf/core/utils` now exports `guardedFetch` and the `OutboundResolver` type. The deployment guide recommends network isolation for the capture worker.
