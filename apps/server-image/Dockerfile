# syntax=docker/dockerfile:1
# StoryShelf product image (#887): `ghcr.io/guptasiddhant/storyshelf:<version>` (with Chromium) and
# `:<version>-hosting` (no browser, capture off). release.yml builds and pushes both on a stable release.
# Settings come from storyshelf.server.jsonc (ADR 0056): mount it at /app/config/storyshelf.server.jsonc
# or pass SHELF_SERVER_CONFIG / SHELF_SERVER_CONFIG_JSON; the environment keeps the secrets.
# Build context MUST be the repo root:
#   docker build -f apps/server-image/Dockerfile .                       # with Chromium (target `full`, the last stage)
#   docker build -f apps/server-image/Dockerfile --target hosting .      # hosting only
#
# Toolchain lines (nub/turbo today, ADR 0047 later) are the ones marked TOOLCHAIN: the
# stage that installs the package manager, the prune, and the two installs (the builder's, which
# bundles, and the runtime's, which is what ships). Nothing else names them.

# TOOLCHAIN 1/4: Node 24 with nub from npm. Slim images ship no system CA store, which nub needs for registry HTTPS.
FROM node:24-bookworm-slim AS toolchain
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm i -g @nubjs/nub@0.9.5

# TOOLCHAIN 2/4: prune the workspace to server-image and its dependencies (output lock renamed to nub.lock).
FROM toolchain AS pruner
WORKDIR /app
COPY package.json nub.lock nub.jsonc turbo.json ./
COPY config ./config
COPY packages ./packages
COPY apps ./apps
RUN nubx --yes turbo@2.11.2 prune server-image --docker --out-dir out && mv out/json/pnpm-lock.yaml out/json/nub.lock

FROM toolchain AS builder
# Native install scripts (bufferutil, from @vercel/postgres) have no prebuilt binary on every
# platform; on linux/arm64 they compile with node-gyp, which needs Python and a C++ toolchain. This
# stage only: the shipped images copy the bundle, never these tools.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=pruner /app/out/json ./
COPY --from=pruner /app/nub.jsonc ./nub.jsonc
COPY --from=pruner /app/turbo.json ./turbo.json
COPY --from=pruner /app/config ./config
RUN chown -R node:node /app
USER node
# TOOLCHAIN 3/4: install the pruned dependencies (dev tooling included: this stage only bundles).
# Up to three attempts: the registry sometimes cuts a large native tarball short under the arm64
# emulated build ("end of file before message length reached"), which failed the v0.19.0 release
# twice. A frozen lockfile makes a retry install exactly the same tree.
RUN --mount=type=cache,target=/root/.cache/nub,id=nub-cache \
    for attempt in 1 2 3; do \
      nub install --frozen-lockfile && exit 0; \
      echo "nub install failed (attempt $attempt of 3)" >&2; sleep 10; \
    done; exit 1
COPY --chown=node:node --from=pruner /app/out/full ./
# Bundle the workspace into one file; pino, pg, Playwright, axe-core and sharp stay external (rolldown.config.ts).
RUN nubx rolldown -c apps/server-image/rolldown.config.ts

# What ships beside the bundle: only the production dependencies of `server-image` (pino, pg,
# playwright-core, axe-core, sharp and their own dependencies), from the same lockfile. Everything
# the bundle inlines is a devDependency there, so none of it is installed. The install runs on the
# target platform, so each architecture gets its own sharp binaries. No compiler: no runtime
# dependency builds from source.
# TOOLCHAIN 4/4: the production-only install.
FROM toolchain AS runtime-deps
WORKDIR /app
COPY --from=pruner /app/out/json ./
COPY --from=pruner /app/nub.jsonc ./nub.jsonc
RUN --mount=type=cache,target=/root/.cache/nub,id=nub-cache \
    for attempt in 1 2 3; do \
      nub install --frozen-lockfile --prod --filter-prod server-image && exit 0; \
      echo "nub install failed (attempt $attempt of 3)" >&2; sleep 10; \
    done; exit 1

# The hosting variant starts with capture off and loads only pino and pg (measured at boot, #1556):
# `playwright-core`, `axe-core` and `sharp` are imported on first capture, never at startup. Drop
# their links and store entries; the rest of the tree is untouched.
FROM runtime-deps AS hosting-deps
RUN cd node_modules \
    && rm -rf playwright-core axe-core sharp .store/playwright-core@* .store/axe-core@* .store/sharp@* '.store/@img+'*

# Shared by both variants: the bundle, tini and a non-root user that owns /data.
FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends tini \
    && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/apps/server-image/dist ./dist
COPY --from=builder /app/apps/server-image/package.json ./package.json
# `storyshelf-server` on PATH: `docker run <image> storyshelf-server migrate` (or `doctor`, `purge`,
# `check-storage`) runs it against the same environment as the server. It loads dist/instance.mjs
# (package.json#storyshelf.server) from /app.
RUN printf '#!/bin/sh\nexec node /app/dist/bin.mjs "$@"\n' > /usr/local/bin/storyshelf-server \
    && chmod +x /usr/local/bin/storyshelf-server
# `node` (uid 1000) owns the data volume: SQLite, local storage and scratch space. `/data` is the
# image's default `dataDir`, a code default rather than a baked setting, so a user's file can move it.
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production \
    PORT=3000
# How this image takes its settings: `file` = storyshelf.server.jsonc, and the moved `SHELF_*`
# variables refuse to boot (ADR 0056). The release dry run reads it to launch the previous image.
LABEL org.storyshelf.settings="file"
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["tini", "--"]
CMD ["storyshelf-server", "serve"]

# Hosting only: no browser, so capture is off. The baked file says so (`capture.enabled: false`); a
# user's own file replaces it, and capture still stays off because `playwright-core` is not installed
# here (`hasCaptureBrowser`), while `capture.enabled: true` refuses to boot. Hosting and review work.
FROM base AS hosting
COPY --from=hosting-deps /app/node_modules ./node_modules
COPY apps/server-image/config/hosting.server.jsonc /app/config/storyshelf.server.jsonc
USER node
VOLUME /data

# The default: with chrome-headless-shell for server-side capture. Headless capture needs only the
# shell, so skip the full Chromium download. The browser lives outside /root so the non-root user
# can read it; its version always matches the locked playwright-core.
FROM base AS full
COPY --from=runtime-deps /app/node_modules ./node_modules
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN node node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/*
USER node
VOLUME /data
