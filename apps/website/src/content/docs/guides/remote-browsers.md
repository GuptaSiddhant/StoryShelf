---
title: Remote browsers
description: Render captures in browsers on other machines, a self-hosted Playwright server or a hosted service, and what that changes for baselines, fingerprints and concurrency.
---

A server that launches every browser itself pays for every browser, and can only render the engines it can install. A **remote target** moves the browser elsewhere: the runner connects to a browser over a WebSocket instead of launching one, and everything else (the capture pipeline, diffs, baselines, review) is unchanged. The decisions are in ADR 0007.

With only remote targets in `browsers`, the host needs no installed browsers at all (`playwright-core` only). It is not idle: diffing, parameter extraction, unzipping and, for some targets, serving the Storybook over the connection still run on it, and every screenshot comes back over the WebSocket.

## Targets and baselines

A remote target is named `<engine>@<name>`, for example `chromium@grid`. The name comes from the service's `name` option or its fixed default (`grid`, `azure`, `browserstack`), never from anything that changes (an OS, a browser version, an endpoint).

- A remote target has **its own baselines**. It is never compared with a local render of the same engine: different hosts, fonts and GPU paths would turn every comparison into noise or into false environment migrations. Moving a project from local to remote is a "new engine" bootstrap, like enabling Firefox.
- The name is stored in every snapshot and baseline key, so renaming a target starts fresh baselines for it. A name is lowercase letters, digits and hyphens, starts with a letter or digit, and is at most 32 characters. Two entries of one service (Windows and macOS on one provider) need an explicit `name` on at least one; a clash fails when the runner is created, naming both entries.
- Projects choose targets in **Settings → Capture** like engines. Saving a target the runner does not offer, or that is unavailable, is refused with the reason. Remote capture is opt-in per project: the Storybook, possibly unreleased UI, is rendered by whoever runs the browser.

## Declaring them

Remote services are entries of the runner's `browsers` list, imported from the `/remote` subpath of the runner package. Each is plain configuration; no vendor SDK is needed.

```ts
import { createCaptureRunner, local } from "@storyshelf/runner";
import { azurePlaywright, playwrightServer } from "@storyshelf/runner/remote";

const runner = createCaptureRunner({
  browsers: [
    "chromium", // local; the first target is the default for new projects
    playwrightServer({
      name: "grid",
      endpoint: "ws://playwright:3000/storyshelf",
      sessions: 8, // concurrency cap, see below
    }), // → chromium@grid, firefox@grid, webkit@grid
    // Experimental: not verified against live infrastructure.
    azurePlaywright({
      endpoint: process.env.PLAYWRIGHT_SERVICE_URL!,
      token: process.env.PLAYWRIGHT_SERVICE_ACCESS_TOKEN!,
      sessions: 20,
    }), // → chromium@azure, firefox@azure, webkit@azure
  ],
});

createShelfApp({ database, storage, testing: { runner } });
```

Credentials are operator-level: they are passed in the server's code, from the environment or a secret manager. They are never stored per project, and never logged: the endpoint (it can carry a key) and every header value are removed from the messages the runner surfaces.

| Preset                                      | Package                     | Protocol                       | Reaches the Storybook through                       |
| ------------------------------------------- | --------------------------- | ------------------------------ | --------------------------------------------------- |
| `playwrightServer(...)`                     | `@storyshelf/runner/remote` | Playwright                     | `exposeNetwork` (default)                           |
| `azurePlaywright(...)` (experimental)       | `@storyshelf/runner/remote` | Playwright                     | `exposeNetwork`                                     |
| `browserstack(...)` (experimental)          | `@storyshelf/runner/remote` | Playwright                     | a Storybook URL                                     |
| `remote({ protocol, reach, connect, ... })` | `@storyshelf/runner/remote` | `protocol` (Playwright or CDP) | as `reach` declares (`loopback` or a Storybook URL) |

`remote()` is the generic constructor every preset is sugar over, so a provider without a preset needs no new release. A fixed service declares how it is reached and where:

```ts
remote({
  name: "mygrid",
  engines: ["chromium", "firefox", "webkit"],
  protocol: "playwright", // or "cdp" (Chromium only)
  reach: "loopback", // "url" when the service cannot route back to the host
  connect: { endpoint: "wss://…", headers: { authorization: "Bearer …" } },
  sessions: 4,
  platform: "linux", // reported in the fingerprint when the page cannot tell
});
```

`protocol` and `reach` are declared, never inferred: `reach: "loopback"` makes the runner connect with Playwright's `exposeNetwork: "<loopback>"` (the only pattern supported), and `"url"` means the browser needs a signed Storybook URL. A service that must be woken or started first gives `connect` as a function instead (see [Scale to zero](#scale-to-zero-connect-release-and-refcounted)).

Presets validate when the runner is created, not when the first build runs: a bad name, an empty `engines`, an engine the protocol cannot serve (`firefox` over CDP, or on a Chromium-only runner), `reach: "loopback"` with CDP, a fixed endpoint that is not a WebSocket URL, an unknown option, or two entries with one target all throw. `engines` picks a subset of what a service offers.

The presets other than `playwrightServer` follow each vendor's published connection format and have been checked against a mock, not against a live account (BrowserStack and Azure accounts are not available to this project's tests); report differences you meet.

## From the config file (the product image)

The product image builds no code of yours, so it reads generic remote browsers from the `remoteBrowsers` list of `storyshelf.server.jsonc` and adds each beside the bundled Chromium as `chromium@remote` (the name is configurable). Nothing is on unless the list has an entry. The endpoint and token are secrets, so they stay in the environment; each entry's other keys are in the file:

```jsonc
{
  "remoteBrowsers": [
    {
      "kind": "remote",
      "protocol": "playwright",
      "reach": "loopback",
      "name": "remote",
      "engines": ["chromium"],
      "sessions": 2,
    },
  ],
}
```

| Setting                               | Meaning                                                                                                                    |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `SHELF_REMOTE_BROWSER_ENDPOINT` (env) | Required. `ws(s)://...` (CDP also takes `http(s)://...`). It can carry a key: keep it in your platform's secret store.     |
| `remoteBrowsers[].protocol`           | Required, declared: `playwright` or `cdp` (Chromium only).                                                                 |
| `remoteBrowsers[].reach`              | Required, declared: `loopback` (the service routes back to the host; `playwright` only) or `url` (a signed Storybook URL). |
| `SHELF_REMOTE_BROWSER_TOKEN` (env)    | Optional. Sent as `Authorization: Bearer <token>`. A secret.                                                               |
| `remoteBrowsers[].name`               | Target name half, default `remote`. Not `azure` while an Azure Playwright Workspace is configured.                         |
| `remoteBrowsers[].engines`            | A list of engines, default `["chromium"]`.                                                                                 |
| `remoteBrowsers[].sessions`           | Parallel pages the plan allows, per process; default 1.                                                                    |
| `remoteBrowsers[].maxConnections`     | Most connections this process holds at once; default no cap.                                                               |

`protocol` and `reach` are declared, never inferred. With `reach` set to `url` the image also needs `SHELF_SECRET` and `publicBaseUrl` (see below). A half-set, unknown or malformed configuration stops the server at boot, naming the key and never a value. The endpoint and token are removed from every message the runner surfaces and are never logged; the startup log lists only the names of the remote targets. The Terraform modules take the endpoint and token as secret references (`remote_browser_*_secret_*`) and the rest as `config.remoteBrowsers` (see [AWS](/guides/deployment/aws/) and [GCP](/guides/deployment/gcp/)), and `PLAYWRIGHT_SERVICE_URL` with `PLAYWRIGHT_SERVICE_ACCESS_TOKEN` still adds `chromium@azure`.

## How the browser reaches the Storybook

The Storybook is extracted on the host and served on `127.0.0.1`, which a remote browser cannot open on its own. There are two ways in (ADR 0007, decision 5):

- **`exposeNetwork`** (Playwright's own protocol, on a self-hosted Playwright server and Azure Playwright Workspaces): the runner connects with `exposeNetwork: "<loopback>"`, and the remote browser's requests for `127.0.0.1` are routed back through the connection to the host, so the static server works unchanged and nothing new is exposed. Every asset crosses the WebSocket, so a remote render is slower per page than a local one.
- **A Storybook URL** (CDP-only services and providers that cannot route back such as BrowserStack): the runner is given an absolute, signed URL to the build's published Storybook and navigates there. This needs a `secret` and a confirmed [public origin](/guides/config/#public-origin) (a detected, unconfirmed address does not count). Until both exist such a target is `unavailable` on **System → Capture browsers** with the reason ("no secret: set the server secret, it signs the Storybook URL the remote browser opens" or "no public origin: set publicBaseUrl, or confirm the detected origin on the System page"), settings saves naming it are refused, and a build that still reaches one (a project saved before the origin went away) fails at once with that reason before anything renders: no story runs on the other targets first, and no partial result is stored. Fix the reason and retry the build.

### Signed Storybook URLs

For a `reach: "url"` target the job mints a URL of the form `<public origin>/_s/<token>/` for each render pass and for the parameter pre-pass; the URL is always the build's directory root, ending in a slash, with no `iframe.html`, query or fragment; the runner opens `<url>iframe.html` and the assets beside it, and refuses any other form before it connects. `GET /_s/<token>/<file>` serves static files of that one build and nothing else: no session is needed, the token is the only credential.

- **What a token grants.** Read access to the files of one build of one project (`<projectId>:<buildId>:<expiry>`, plus a `capture` purpose on tokens minted for a render, signed with HMAC-SHA-256; the purpose cannot be added or removed without invalidating the signature). Not the wrapper page, not a directory listing, not the API, not another build, not another route. A token for a build whose project does not match, or a build that was deleted, answers `404`.
- **Key.** Derived from the server `secret` with a fixed context, so a token cannot be mistaken for a session or any other signature. During a rotation a token signed with `previousSecret` is also accepted; once `previousSecret` is removed, outstanding tokens stop working.
- **Lifetime.** Derived from the render: the pass's render budget (15 minutes, or 15 seconds per capture for a big matrix of stories, viewports and engines) plus 5 minutes, at least 2 hours and at most 24 hours. A project can set its own lifetime instead, in whole seconds from 1050 to 86400, under **Settings → Capture** (project admins) or as `storybookUrlTtlSeconds` on `PATCH /api/v1/projects/:slug`; clear it to return to the derived value. The write-time floor is 1050 seconds (50 captures at 15 seconds each plus a 5 minute grace); a shorter value is refused (`400`). Previously stored shorter overrides keep their configured lifetime: renders use smaller slices and their timeout is capped to the token lifetime less the grace. If that leaves less than 15 seconds, or one story expands to more captures than a slice can hold, the render fails with an instruction to increase or clear the override. An explicit render timeout is capped the same way. A fresh token is minted whenever a render pass starts (a retried pass, a crash-isolation pass and a shard that waited in the queue each get their own), so the lifetime only has to outlast one pass. A pass whose budget would outlast the lifetime (about 5700 captures at the 24 hour ceiling, fewer with a project override; a legacy short override can require slices smaller than 50 captures) is rendered in slices of stories, each with a freshly minted URL, so a huge build never dies when its token does; the cost is one browser start per slice. A token that claims more than 24 hours is refused even when it is correctly signed.
- **Rate limit.** Each client IP may make 6000 requests a minute to the route (a render fetches thousands of assets from one farm address). `testing.storybookUrlRateLimit` changes it. Over the limit the route answers `429` with `Retry-After` before it looks at the token, so the answer says nothing about whether a token is valid; raise the limit when a large farm shares one outbound address.
- **Every refusal looks the same.** A malformed, tampered, expired or unknown token, a path outside the build and a missing file all answer an identical `404`; the reason is only in the server's debug log.
- **Responses** carry `Cache-Control: private, no-store` (unless you opt in to [browser caching of capture assets](#browser-caching-of-capture-assets-opt-in)), `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow` and `X-Content-Type-Options: nosniff`. A served file also answers `Access-Control-Allow-Origin: *` (never with credentials), so a sandboxed frame without cookies can load the module scripts of a Storybook through a signed URL; a refusal carries no CORS header. In the `sandboxed` and `subdomain` [hosting modes](/guides/security/) a served file also carries the same sandbox `Content-Security-Policy` as the other published routes, and a request that carries a StoryShelf session cookie gets the same `404` as any other refusal: a remote browser holds no session.
- **One reader.** The route serves files through the same handler and the same access rule as the published Storybook routes (a signed token, or a build anyone may open, or a signed-in viewer), so paths, the manifest and content types behave identically. `/_s/` is not the `/_/` short link.
- **Without `testing`** the route answers `404` as if it did not exist; a hosting-only instance never mints or serves one.
- **The token is kept out of logs.** The request log, the OpenTelemetry `url.full` attribute, attempt logs, failure text and error serializers replace `/_s/<token>` with `/_s/[redacted]`.

### Browser caching of capture assets (opt-in)

A render opens the same Storybook assets (the manager and preview bundles, fonts) for every story, and by default each one is fetched again because a signed answer is `private, no-store`. If the farm's browsers fetch them across your network, that dominates a long run. You can let the **browser** keep those assets for a bounded time:

```ts
createShelfApp({
  // ...
  config: { captureAssets: { cacheMaxAgeSeconds: 600 } },
});
```

- **Off by default.** `0` or unset keeps `no-store`. A positive value (a whole number up to `3600`) is a cap. The answer says `Cache-Control: private, max-age=N`, where N is the least of that cap, one hour and the **time left on the token**, so a cached copy never outlives the grant that fetched it. Near the end of a token's life the answer goes back to `no-store`.
- **Only for renders, only for assets.** Just a successful answer for a token the server minted for a render pass (the `capture` purpose), for a file of a published, content-addressed build. A preview link, an older token, an error, a refusal and a build stored the old way stay `no-store`. A caller cannot opt itself in with a query string or header. The runner is handed a URL and sets no headers.
- **It is a browser cache, nothing more.** `private` only: no shared proxy or CDN may store it, there is no `s-maxage` and no service worker. Compression still negotiates (`Vary: Accept-Encoding` unless `publishedCompression` is `false`).
- **Every request that reaches the server is still checked.** What a browser already holds fresh is served without asking, so **revoking access, purging a build, rotating the secret or shortening a project's token lifetime cannot pull bytes back** from a browser that already has them, until their freshness ends (at most the cap). Pick a cap you are comfortable with, and do not call a fresh URL "clearing" anything: a new URL is a new cache entry, not an invalidation.
- **A published build should not change under a running render.** Freshness assumes it. Uploading a new manifest to a build that is already published changes what its URLs serve, so a browser that cached the old bytes keeps them until their freshness ends; the re-upload also queues a new capture, whose fresh token is a new URL and so a new cache entry. Do not re-upload to a build while a render of it is running.
- **Where it helps.** Stories of a pass that share one browser context reuse the assets. A **new context** (isolated captures, a recycled or restarted browser, a different shard) starts with an empty cache and fetches again, so the saving depends on how the runner groups stories. The server does not turn on page or context sharing to get a win.
- **Evidence so far.** A customer reported a 139-story run dropping from 21,255 asset requests (237 s, 36 failures) to a patched build's 64 s with no failures, and a 556-story run finishing in 174 s with 2,360 requests. Those are one deployment's reports, not guaranteed timings and not independently reproduced here. The repository's own checks count real requests from a real browser to confirm the mechanism; measure your own farm before relying on a number.

**What the provider sees.** The remote service receives the URL, and a hosted service may record it (BrowserStack stores the URLs a session visits, for example). The token is the only secret in it and it expires, so keep the lifetime short, and treat a provider's session logs as holding a read link to that build for that long. Use a self-hosted farm with `exposeNetwork` when a Storybook must not leave your network at all.

## Ownership and cleanup

A remote run never owns the browser process. On completion, failure, cancellation or recycling it closes only the pages and contexts it created, disconnects its client, and releases any provider lease once with the first outcome (`finished`, `failed` or `cancelled`). It never calls `Browser.close`, closes the default context, or touches pages created by another client. Cleanup is bounded and idempotent, so a cancel/recycle race cannot double-release a lease or hide the original error.

Recycling is a detach/reconnect, not a fresh browser process: `recycleBrowserEvery` still bounds a run's memory, but a long run does not promise a clean provider machine. A provider may tear down the machine only when its final legitimate lease is released; that is why the runner releases the lease instead of keeping the connection alive to hide an error.

## What is measured in the browser

The capture fingerprint (see [Capture](/concepts/capture/)) of a local render comes from the host: its platform and its `fc-list` fonts. For a remote render both describe the wrong machine, and a fingerprint that cannot see the remote would let a provider-side image change through without a diff, and on the default branch rewrite the baselines as a migration. So a remote render reports its environment from the browser it drove:

- `browserVersion`: what the connection reports.
- `platform`: the OS the page reports (`navigator.userAgentData`, else `navigator.platform`), normalised (`linux`, `windows`, `macos`), falling back to the service's configured `platform`. Never `process.platform`.
- `deviceScaleFactor`: `window.devicePixelRatio` of the page.
- `fontsHash`: a digest over a fixed list of 44 common font families, each tested in a blank page by measuring text against the generic family it would fall back to. `fc-list` is not used. Changing that list would re-baseline every remote target, so it is part of the fingerprint's contract.

A field the runner cannot determine (a page that would not open) is omitted, and an unknown fingerprint component is not read as a change. The measurement is bounded: `timeouts: { probeMs }` on `remote()` (default 15 000 ms; the other presets use the default) caps how long a render waits for it. If it overruns or fails, the render goes on with those fields unknown and a warning in the log, and the page it used is closed. If the build is cancelled while it runs, the render stops at once and its lease is released as `cancelled`; a cancel is never recorded as an unknown environment. Provider browser builds move: pin the browser version in the preset where it has one (`browserVersion` on BrowserStack), because every move is a baseline migration on the default branch.

## Sessions and failures

- `sessions` is the plan's parallel-session limit. For a remote target the runner renders at most that many pages at once, instead of sizing pages from this host's CPU and memory. The cap is **per target and per process**: concurrent shards of one target share one limiter, so they do not multiply it. An explicit `concurrency` can lower a render's share, never raise it. It defaults to 1; set it to what you pay for.
- `sessions` is per app instance. When several instances share one provider plan, divide the limit among them. For a self-hosted farm put the cap on the farm (below). A shared limit across instances is not built.
- Connection-level failures (a refused or dropped connection, a timeout, "no capacity", 429 and 5xx answers) are retried with exponential backoff (500 ms, doubling, three retries by default; `retry: { attempts, backoffMs }` and `timeouts: { connectMs }` on `remote()`) **before** the render sees them, so a provider outage is not treated as a story crash. When the retries are spent the job fails at once with the reason (a `TargetLaunchError`), not through crash isolation. The reason is one bounded line made from the error's message and its causes with the connection's secrets removed; a driver that throws an event object (a WebSocket error) instead of an `Error` is read by what the event says, and such an outage is retried like any other connection failure.
- A failure that no retry fixes (refused credentials, a missing endpoint, mismatched versions) also marks the target `unavailable` with the reason on **System → Capture browsers**, until the server restarts. A service that is merely down does not: it stays offered, and the next build tries again. A project that already has an unavailable remote target keeps it and sees the reason; its builds fail at once with that reason, before anything renders. Restore the target by fixing the reason (and restarting the server when the target was marked by a failed launch), or remove it in **Settings → Capture** by saving the targets you want; see [project settings](/guides/project-settings/).
- **Reachability.** A launch or connect failure (a `TargetLaunchError`) marks the target **unreachable** with the time and a fixed reason class (`connection`, `not-installed` or `launch`), never the endpoint, a header or a lease; the next build that renders on the target clears it. It is kept in memory per process, so a restart starts clear. A site admin reads it as `targets: { "<target>": "ok" | "unreachable" }` in the `POST /api/v1/health` answer (the open `GET` answer is unchanged, and the status stays `ok`: the server is up), and as an **unreachable** badge with the time and a link to this guide on **System → Capture browsers**. Admin channels get one `sys:target-unreachable` notification when a target becomes unreachable and one `sys:target-recovered` when it renders again, never one per failed build.
- A page that crashes while rendering is a crash like a local one and goes through crash isolation as usual. A **lost connection** is different: when the remote browser disconnects in the middle of a pass, the runner stops scheduling stories on it, lets the pages already running settle, and ends the pass with one error (`The remote browser disconnected during the capture pass`) instead of recording a failure for every story that was left. The lease is released as `failed`, and the job is retried through the queue's usual redelivery: a retry connects to a new browser and renders from the start (for a sharded build, the shard's rows from the lost attempt are replaced). Stories captured before the drop are not marked failed. If every attempt is lost, the build fails with that error. A cancelled build stays cancelled, and an error that names the endpoint or credentials is never logged.
- Browser recycling (`recycleBrowserEvery`) releases the old connection and opens a new remote session instead of relaunching; it never sends `Browser.close`.

### What each run logs

At the start of a remote run the runner logs one `remote sizing` line per target with the limits as configured and as they apply: `pages` (the target's page limit, per target and per process), `pagesPerConnection`, `effectivePagesPerConnection` (the lowest of the applicable limits: `pages`, `pagesPerConnection` where the runner enforces it, and the run's `concurrency`), and `maxConnections` (per process; `null` means no cap), plus `scope`, `experimental` and, for an experimental preset, `verification`. A `sessions` function is read at that moment. The line carries no endpoint, header, credential or lease, and nothing is measured on the app host: the browser's environment is still measured in the browser.

## Self-hosted farm

The official Playwright image running `playwright run-server`, **pinned to exactly the `playwright-core` version of the runner**:

```sh
docker run --rm --init -p 3000:3000 --ipc=host --user pwuser --workdir /home/pwuser \
  mcr.microsoft.com/playwright:v1.63.0-noble \
  npx -y playwright@1.63.0 run-server --port 3000 --host 0.0.0.0 --path /storyshelf-4f1c --max-clients 8
```

then `playwrightServer({ endpoint: "ws://<host>:3000/storyshelf-4f1c", sessions: 8 })`. Both the image tag and the `playwright@` version must equal the runner's `playwright-core` (`1.63.0`); a test in the runner package fails when this page drifts from it.

Playwright connect needs the client and the server on the same minor version. When they differ the server refuses the handshake, and the runner reports, with the endpoint removed: `Playwright version mismatch: the server runs v1.40 but this runner's playwright-core is 1.63.0; run the server at exactly 1.63.0`. The target is marked unavailable; upgrade whichever side is behind.

What a bare `run-server` does, measured against the pinned version:

- **No authentication.** Anyone who can reach the port and knows `--path` can start browsers. A wrong path is refused at the handshake (`400`), so a long random `--path` is the only gate it has. Keep the port off the internet: put it on a private network, or behind a reverse proxy that checks a token (`playwrightServer({ token })` sends `authorization: Bearer …`) and terminates TLS (`wss://`).
- **A client cap that queues.** `--max-clients` bounds concurrent connections, but a connection over the cap is not refused: it waits until a slot frees, which the runner sees as a connect timeout (30 s by default, then retried). Set `--max-clients` to at least the number of renders that can run at once (one connection per render, so `testing.concurrency` times the shards in flight), and raise `connectTimeoutMs` if renders outnumber it. `sessions` still bounds the pages each target renders.
- **Browsers on the server.** The image carries Chromium, Firefox and WebKit. Size it for the pages you allow: roughly 100 to 300 MB each.

For several pools, declare one `playwrightServer` per pool with its own `name` and endpoint (`firefox@pool-b`, `chromium@pool-a`): each target maps to its endpoint, so no job routing is needed.

## Scale to zero: `connect`, `release` and `refCounted`

A fixed `connect` object cannot start, wake or pick something before a connection. Give `connect` as a function (sync or async) and, optionally, a `release`:

```ts
remote<{ id: string }>({
  name: "pool",
  engines: ["chromium"],
  protocol: "playwright",
  reach: "loopback",
  sessions: 4,
  timeouts: { acquireMs: 20_000 },
  // Before each connection: wake a server, pick one per shard, mint a token.
  connect: async ({ engine, buildId, runId, shardIndex, purpose, attempt, signal }) => {
    const server = await pool.wake(shardIndex ?? 0, signal); // your provider's client
    return {
      endpoint: server.endpoint,
      headers: { authorization: `Bearer ${server.token}` },
      lease: { id: server.id }, // handed back to release, never logged
    };
  },
  // Once, after the render that used the connection finished, failed or was cancelled.
  release: async (lease, { outcome, error }) => {
    await pool.suspend(lease.id); // outcome: "finished" | "failed" | "cancelled"
  },
});
```

**The context `connect` receives**

| Field        | Meaning                                                                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine`     | The engine being connected.                                                                                                                    |
| `buildId`    | The StoryShelf build; the same for every shard.                                                                                                |
| `runId`      | The shard's id; the build id when the render is not sharded.                                                                                   |
| `shardIndex` | The shard's **1-based** position in the plan, and **`undefined` (never `0`) when the build is not sharded**. Stable if a shard is retried.     |
| `purpose`    | `render` (a build or shard), `extract` (the parameter pre-pass) or `tests` (`.test()` entries). The pre-passes connect too.                    |
| `attempt`    | This connection's attempt, from 1; every retry connects anew.                                                                                  |
| `signal`     | Aborts while `connect` is pending: on `timeouts.acquireMs`, a cancel (user, build, render budget) and shutdown. Spent once `connect` resolves. |

**Lifecycle**

- `connect` runs once per connection: a render, a shard, a browser recycle, and each pre-pass. Calls can overlap, so shards of one build can each get their own server.
- `release` runs exactly once for every connection that returned a `lease`: when the render ends (`finished`), fails (`failed`, with the error), or is cancelled (`cancelled`); when the handshake fails after `connect` returned (`failed`, before the retry connects again); and for leases still held at shutdown (`cancelled`). **It is skipped when `connect` returns no lease**, and a warning says so once per target if `release` is set. `release` is awaited with its own `timeouts.releaseMs` (default 30 s); a throw or a timeout is logged (the error's class only, never its message or the lease) and never fails the render.
- If `connect` itself throws after starting something, there is no lease to release: attach one to the error (`new RemoteConnectError(message, { lease })`) and it is released as `failed`.
- `timeouts.acquireMs` bounds the `connect` function; `timeouts.connectMs` starts when it resolves and bounds the handshake. A lease that arrives after `acquireMs` is released at once.
- The connection `connect` returns must be `endpoint`, `headers` and `lease` only: `protocol` and `reach` are declared on `remote()`, and a wrong scheme or an extra field fails the job.
- `sessions` can be a function, read each time a render pass starts and a page waits for a slot, for a provider whose cap follows the servers it has woken. A value that is not a finite number keeps the last good one (and logs once); below 1 counts as 1.
- Playwright's `remote()` and `playwrightServer()` accept `maxPagesPerConnection`, a positive integer that limits the pages on each connection independently of the target-wide `sessions` budget. Two pages per connection worked as a starting point on one 2 GB browser host; measure and tune it for your workload. The local loopback Storybook server allows successful files to be cached for one hour within a capture run. Signed Storybook URLs retain their own cache and access policies.
- `maxConnections` (on `remote()`, `playwrightServer()` and `defineRemote`) caps how many connections this process holds to the service at once. It is separate from `sessions` (pages) and `maxPagesPerConnection`: a connection counts from the moment it is requested until its render has ended, and one connection shared by several pages counts once. Each lease counts separately, including every lease of one `refCounted` pool, because each is a real connection to the provider: size `maxConnections` against the connections a scale-to-zero pool will open, not against its one shared resource. Renders over the cap wait; a cancelled build ends its wait without taking a slot. A wait longer than `timeouts.acquireMs` is logged once with the target and the limit. Unset means no cap, as before. The cap is per process: it does not coordinate several StoryShelf instances.
- `createCaptureRunner({ staticCompression: true })` enables gzip for compressible loopback assets when accepted by the browser. It defaults off, limits eligible files to 512 KiB and reserves at most 4 MiB per server for compressed assets, and costs CPU and memory on cold starts. Larger assets and requests that do not accept gzip use uncompressed responses; signed URLs are unaffected.
- Playwright remote captures retry one navigation timeout, screenshot timeout or observed page crash on a fresh page and context, within the same page limits. A disconnected browser is reported as a failure instead of being replaced while sibling captures may be active. Play/assertion failures, cancellation and capture-delivery failures are not retried; retry attempts and outcomes are logged.

**Errors**

- A throw in `connect` is retried like a failed handshake (`retry`) and then fails the job with a `TargetLaunchError` reading `acquire failed: <message>`; the target stays offered.
- Throw `RemoteConnectError(message, { transient: false })` (or any error with `transient: false`) for one that no retry fixes, such as expired credentials: it also marks the target unavailable until restart. Add `scope: "job"` to fail only this job and keep the target offered, for example when a per-shard server is gone.
- The endpoint, headers and every value inside the `lease` are scrubbed from error text and never logged, stored or put on a span. Keep credentials in the endpoint, headers or lease, not in the messages you throw.

**Sharing one server: `refCounted`**

When all shards of a build use one resource (a computer woken once, suspended after), `refCounted` from `@storyshelf/runner/remote` counts the connections for you:

```ts
const computer = refCounted({
  open: async (context, signal) => ({ host: await wake(signal) }), // first connection; idempotent
  close: async (resource) => await suspend(resource.host),
  idleMs: 120_000,
});

remote({
  /* name, engines, protocol, reach, sessions … */
  connect: computer.connect((resource) => ({ endpoint: `wss://${resource.host}/run` })),
  release: computer.release,
});
```

- `open` is shared by concurrent first connections and must be **idempotent** (check state, wake only if not ready): it runs again after a failed `close` and can overlap a `close` that timed out. Its `signal` aborts when every waiting connection was cancelled, and at shutdown; clean up when it does, or throw an error with a `resource` property so the pool closes it.
- `close` runs `idleMs` after the last release (required: set it longer than the gap between a build's passes, the pre-passes and shards connect close together). A connection arriving while it closes waits, then opens again.
- A `close` that throws or exceeds `closeTimeoutMs` (default 30 s) leaves the resource `unknown`: the next connection calls `open` again and the idle timer retries the close. The error's class is logged, never its message.
- **Shutdown.** `lifecycle.teardown()` (what the app runs on SIGTERM) aborts pending `connect` signals, releases every held lease as `cancelled`, then closes every pool at once, ignoring `idleMs`. There is no `close()` on the runner. Pools register themselves in a process-wide registry, so two apps in one process would close each other's pools, and tests must call `pool.dispose()`.

### Example: a hibernating Fly Sprite

The demo app (`apps/fly-app`) renders on a [Fly Sprite](https://sprites.dev) that wakes for a build and sleeps afterwards. The Sprite runs `playwright run-server` behind a small proxy that refuses requests without a shared secret. The target is plain configuration: `refCounted` wakes the Sprite by polling its `/healthz`, and the Sprite pauses by itself once the connections close, so `close` has nothing to do.

```ts
import { refCounted, remote } from "@storyshelf/runner/remote";

const secret = process.env.SPRITE_BROWSER_SECRET ?? "";
const pool = refCounted<string>({ idleMs: 60_000, open: wakeSprite, close: () => {} });
remote({
  name: "sprite",
  engines: ["chromium"],
  protocol: "playwright",
  reach: "loopback",
  timeouts: { acquireMs: 65_000 },
  connect: pool.connect((url) => ({
    endpoint: url.replace("https:", "wss:"),
    headers: { "x-storyshelf-secret": secret },
  })),
  release: pool.release,
});
```

Keep the proxy's secret and the platform token in the host's secrets. Only the connection's endpoint, headers and `lease` are scrubbed: the platform token is used inside `open`, outside that path, so it must never reach an error message there.

## Upgrading from 0.7

0.8 is a breaking release for `remote()`; a 0.7 call fails at runner creation with a message naming the replacement. The presets (`playwrightServer`, `azurePlaywright`, `browserstack`, `cdp`) keep their options.

| 0.7                                                | 0.8                                                                                                              |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `connect: (engine) => ({ protocol, endpoint, … })` | `protocol` and `reach` on `remote()`; `connect: { endpoint, headers }`, or a function receiving a context object |
| `exposeNetwork: "<loopback>"` on the connection    | `reach: "loopback"` (`"url"` for none)                                                                           |
| `connectRetries`, `connectBackoffMs`               | `retry: { attempts, backoffMs }`                                                                                 |
| `connectTimeoutMs`                                 | `timeouts: { connectMs }`                                                                                        |
| `acquire` (0.7.1 only)                             | merged into `connect`                                                                                            |

## Other services

**Experimental presets.** `azurePlaywright` and `browserstack` are marked experimental: they were written against the providers' documentation and are **not verified against live infrastructure**, because no provider credentials were available to check them. Treat a first run as a trial, pin versions, and report what you find. The mark is `experimental: true` on the returned service and shows in the run's sizing log (`verification: "not verified against live infrastructure"`). It changes no behavior; it is removed once someone verifies the preset.

- **Browserless** and other CDP services: `remote({ protocol: "cdp", reach: "url", connect: { endpoint, headers } })` on the Playwright runner (Chromium only, and noticeably lower fidelity than Playwright's own protocol, which is acceptable because the target is its own engine with its own baselines). Both need a Storybook URL.
- **Azure Playwright Workspaces** (experimental): `azurePlaywright({ endpoint, token, os, sessions })`, with the workspace's browser endpoint (`PLAYWRIGHT_SERVICE_URL`) and access token; it passes `os` and the API version as query parameters.
- **BrowserStack** (experimental): `browserstack({ username, accessKey, os, browserVersion, engines, sessions })`; the credentials travel in the connection's capabilities and are scrubbed from messages. Needs a Storybook URL.
- Real devices and real Safari go through WebDriver and Appium, not a connect endpoint, and are not covered.
