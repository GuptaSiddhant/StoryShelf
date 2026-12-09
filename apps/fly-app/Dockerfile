# syntax=docker/dockerfile:1
# Fly demo — local adapters, workspace versions, rolldown bundle.
# Demo data is not baked in: `apps/fly-app/seed.sh` uploads it after deploy (see fly.yml).
# Build context MUST be repo root: `fly deploy . --config apps/fly-app/fly.toml --dockerfile apps/fly-app/Dockerfile`
# Turbo 2.11+ prunes nub.lock natively (pnpm v9 format) — output lock is
# pnpm-lock.yaml, renamed to nub.lock for `nub install --frozen-lockfile`.

# Build stages run on Node 24 with nub from npm: nub 0.9.5 enforces devEngines.runtime (24.x) and
# would otherwise try to download Node at build time. Slim images ship no system CA store, which
# nub needs for registry HTTPS.
FROM node:24-bookworm-slim AS nub
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && npm i -g @nubjs/nub@0.9.5

FROM nub AS pruner
WORKDIR /app
COPY package.json nub.lock nub.jsonc turbo.json ./
COPY config ./config
COPY packages ./packages
COPY apps ./apps
RUN nubx --yes turbo@2.11.2 prune fly-app --docker --out-dir out && mv out/json/pnpm-lock.yaml out/json/nub.lock

FROM nub AS builder
WORKDIR /app
USER root
# Copy pruned package.json + lock for install (json) plus nub config
COPY --from=pruner /app/out/json ./
COPY --from=pruner /app/nub.jsonc ./nub.jsonc
COPY --from=pruner /app/turbo.json ./turbo.json
COPY --from=pruner /app/config ./config
RUN chown -R node:node /app
USER node
# Install only pruned deps (fly-app + its 5 workspace deps) — pruned lock is 116K vs 312K
RUN --mount=type=cache,target=/root/.cache/nub,id=nub-cache \
    nub install --frozen-lockfile
# Then copy pruned source for bundling (full) — overwrites package.json with full source.
# Owned by `node`: rolldown writes its bundled config next to rolldown.config.ts and emits dist/.
COPY --chown=node:node --from=pruner /app/out/full ./
# Bundle workspace @storyshelf/* into single mjs; keep native + npm deps external
RUN nubx rolldown -c apps/fly-app/rolldown.config.ts

FROM node:24-bookworm-slim
WORKDIR /app
# Copy bundled server + chunks and hoisted node_modules (external npm deps + native)
COPY --from=builder /app/apps/fly-app/dist ./dist
COPY --from=builder /app/apps/fly-app/package.json ./package.json
COPY --from=builder /app/apps/fly-app/migrate-to-s3.sh ./migrate-to-s3.sh
COPY --from=builder /app/node_modules ./node_modules
# `storyshelf-server` on PATH, loading dist/instance.mjs (package.json#storyshelf.server) from /app.
RUN printf '#!/bin/sh\nexec node /app/dist/bin.mjs "$@"\n' > /usr/local/bin/storyshelf-server \
    && chmod +x /usr/local/bin/storyshelf-server
# Install the browser + system deps (node:slim has none) with the app's own
# hoisted playwright-core, so the browser build always matches the locked
# version. `chromium.launch()` runs headless, which uses chrome-headless-shell
# only, so skip the full Chromium download (~190 MB compressed).
RUN node node_modules/playwright-core/cli.js install --with-deps --only-shell chromium
ENV NODE_ENV=production
ENV PORT=3000
# No StoryShelf setting here: the data directory (`dataDir`, default /data) and every other setting
# are in storyshelf.server.jsonc, and a variable that sets one refuses boot (ADR 0056, #1088).
# The release dry run reads this label to launch this image as the previous release.
LABEL org.storyshelf.settings="file"
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["storyshelf-server", "serve"]
