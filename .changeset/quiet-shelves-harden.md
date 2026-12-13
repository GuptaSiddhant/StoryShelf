---
"@storyshelf/app": patch
"@storyshelf/core": patch
---

Security: sandbox signed capture answers, guard git-provider requests, add anti-framing and nosniff headers

Hardening across hosting, integrations and the API:

- **Signed capture answers.** In the `sandboxed` and `subdomain` hosting modes, `/_s/<token>/*` answers carry the same sandbox `Content-Security-Policy` as the other published routes, and a request there that carries a StoryShelf session cookie gets the usual `404`. `trusted` mode is unchanged.
- **Git-provider requests.** Every GitHub request a project's integration makes (statuses, check runs, annotations, pull-request lookups, comments, branch checks and the App token exchange) goes through the outbound guard, as GitLab already did. A GitHub Enterprise Server host on a private network needs its host in `outbound.allowHosts`. A failed delivery is stored on the channel and in the delivery log as its HTTP status alone (`HTTP 502`), without the receiving host's answer body.
- **Response headers.** Portal pages send `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: DENY`; every answer sends `X-Content-Type-Options: nosniff` unless it sets its own. Published files and content hosts keep their own headers.
- **Baseline export.** `GET /api/v1/projects/:slug/baselines/export?branch=…` validates `branch`: a malformed value, or a branch with no baselines, is a JSON `400` that does not repeat it.
- **API console.** `/api/v1/docs` loads one pinned `swagger-ui-dist` release (5.36.0) with Subresource Integrity hashes.
