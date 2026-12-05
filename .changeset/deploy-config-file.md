---
"create-storyshelf": minor
---

Breaking: the scaffold writes storyshelf.server.jsonc and reads its settings from it

A scaffolded server project now has a `storyshelf.server.jsonc` with a `$schema` line, beside `package.json`. `src/index.ts` reads `dataDir` and `publicBaseUrl` from it through `defineShelfInstance(async (_env, file) => ...)`, and `.env.example`, the README, the Dockerfile and `compose.yaml` no longer name `SHELF_PUBLIC_BASE_URL` or `SHELF_DATA_DIR`: move the values into the file (the Docker data volume is now `/app/data`). The `--cloud` stub passes a `config` object to the Terraform module, which takes it as one variable instead of per-setting variables (GCP's `public_base_url` is `config.publicBaseUrl`).
