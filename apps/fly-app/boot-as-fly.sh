#!/usr/bin/env bash
# Boots a demo image the way Fly runs it (#1088), so a deploy that cannot start fails in CI first.
# Everything comes from the repository's own fly.toml, not from a copy: its [env], its [[files]]
# (mounted read-only at their guest paths), its [[mounts]] (a fresh Docker volume), its
# internal_port and its health check path. FLY_APP_NAME is set, as Fly does. Every Fly secret the
# owner has set is passed with a throwaway value; the Tigris secrets point at an S3 emulator (floci,
# pinned as in .github/emulated-cloud/aws.sh) that holds the bucket storyshelf.server.jsonc names.
#
#   apps/fly-app/boot-as-fly.sh <image> [after-runbook|today]
#
# `after-runbook` (default): the secrets as the cut-over runbook leaves them (#1088). The image must
#   answer the health check with sign-in on; exits non-zero otherwise.
# `today`: also the four secrets that v0.20.0 retired (SHELF_AI_MODEL, SHELF_PUBLIC_BASE_URL,
#   SHELF_S3_BUCKET, SHELF_ADMIN_EMAIL), as set on Fly before the runbook. The image must refuse to
#   start and name each of them; exits non-zero if it starts.
#
# Run from the repository root with Docker, Python 3.11+ (tomllib) and an installed workspace (the
# bucket name is read with core's JSONC parser). Values here are throwaway and never printed.
set -euo pipefail

IMAGE="${1:?usage: boot-as-fly.sh <image> [after-runbook|today]}"
MODE="${2:-after-runbook}"
TOML=apps/fly-app/fly.toml
FLOCI_IMAGE="floci/floci@sha256:8e4febf54c41f18b68d7970e81143fea68ed5f50c54688fae0f23a122587a7b5"
NET=fly-boot
APP=fly-boot-app
VOLUME=fly-boot-data
HOST_PORT="${FLY_BOOT_PORT:-3100}"

# The Fly secrets the owner has set (names from #1088), each with a throwaway value. The Tigris
# values point at the emulator.
SECRETS=(
  SHELF_SECRET=fly-boot-secret-of-at-least-32-characters
  SHELF_ADMIN_PASSWORD=fly-boot-admin-password
  SHELF_ADMIN_TOKEN=fly-boot-admin-token-of-at-least-32-characters
  SHELF_DEMO_VIEWER_PASSWORD=fly-boot-viewer-password
  ANTHROPIC_API_KEY=sk-ant-api03-fly-boot-not-a-key
  AWS_ACCESS_KEY_ID=test
  AWS_SECRET_ACCESS_KEY=test
  AWS_REGION=us-east-1
  AWS_ENDPOINT_URL_S3=http://floci:4566
  FLY_SPRITES_TOKEN=fly-boot-sprites-token
  SPRITE_BROWSER_SECRET=fly-boot-sprite-secret
  # Set by Fly itself on every machine.
  FLY_APP_NAME=storyshelf
)
RETIRED=(SHELF_AI_MODEL SHELF_PUBLIC_BASE_URL SHELF_S3_BUCKET SHELF_ADMIN_EMAIL)
if [ "$MODE" = today ]; then
  for name in "${RETIRED[@]}"; do SECRETS+=("$name=fly-boot-retired-value"); done
elif [ "$MODE" != after-runbook ]; then
  echo "unknown mode: $MODE" >&2
  exit 2
fi

cleanup() {
  docker rm -f "$APP" floci >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

# fly.toml as `docker run` arguments, one per line: -e for [env], -v for [[files]] and [[mounts]].
# A [[files]] local_path is relative to the repository root, where every deploy runs.
mapfile -t FLY_ARGS < <(python3 - "$TOML" "$VOLUME" <<'PY'
import os, sys, tomllib
toml = tomllib.load(open(sys.argv[1], "rb"))
for name, value in toml.get("env", {}).items():
    print("-e"); print(f"{name}={value}")
for entry in toml.get("files", []):
    print("-v"); print(f"{os.path.abspath(entry['local_path'])}:{entry['guest_path']}:ro")
for mount in toml.get("mounts", []):
    print("-v"); print(f"{sys.argv[2]}:{mount['destination']}")
PY
)
read -r PORT CHECK_PATH < <(python3 - "$TOML" <<'PY'
import sys, tomllib
service = tomllib.load(open(sys.argv[1], "rb"))["http_service"]
checks = service.get("checks", [{}])
print(service["internal_port"], checks[0].get("path", "/"))
PY
)

# The bucket the config file names, read with the same JSONC parser the server uses.
FILE=$(python3 -c 'import sys, tomllib; print(tomllib.load(open(sys.argv[1], "rb"))["files"][0]["local_path"])' "$TOML")
# Also the storage kind the demo should report: "local" when the file says so (the documented
# rollback), else "s3" once a bucket is named; the volume otherwise.
read -r BUCKET STORAGE_KIND < <(node --input-type=module -e '
  import { createRequire } from "node:module";
  import { readFileSync } from "node:fs";
  const { parse } = createRequire(process.cwd() + "/packages/core/package.json")("jsonc-parser");
  const storage = parse(readFileSync(process.argv[1], "utf8"))?.storage ?? {};
  const kind = storage.kind === "local" ? "local" : storage.bucket ? "s3" : (storage.kind ?? "local");
  process.stdout.write(`${storage.kind === "local" ? "-" : (storage.bucket ?? "-")} ${kind}\n`);
' "$FILE")
[ "$BUCKET" = - ] && BUCKET=""

docker network create "$NET" >/dev/null
docker run -d --name floci --network "$NET" -p 4566:4566 "$FLOCI_IMAGE" >/dev/null
for _ in $(seq 1 60); do
  curl -sS -o /dev/null http://127.0.0.1:4566/ 2>/dev/null && break
  sleep 2
done
if [ -n "$BUCKET" ]; then
  # A placeholder bucket name may be refused here; the server then refuses it too.
  curl -fsS -o /dev/null -X PUT "http://127.0.0.1:4566/${BUCKET}" || echo "the emulator did not create the bucket"
fi

secret_args=()
for pair in "${SECRETS[@]}"; do secret_args+=(-e "$pair"); done
docker volume create "$VOLUME" >/dev/null
docker run -d --name "$APP" --network "$NET" -p "$HOST_PORT:$PORT" \
  "${FLY_ARGS[@]}" "${secret_args[@]}" "$IMAGE" >/dev/null

mkdir -p "${RUNNER_TEMP:-.tmp}"
healthy() {
  for _ in $(seq 1 45); do
    if curl -fsS "http://127.0.0.1:${HOST_PORT}${CHECK_PATH}" -o "${RUNNER_TEMP:-.tmp}/fly-boot-health.json" 2>/dev/null; then
      return 0
    fi
    [ "$(docker inspect -f '{{.State.Running}}' "$APP")" = true ] || return 1
    sleep 2
  done
  return 1
}

if [ "$MODE" = today ]; then
  if healthy; then
    echo "::error::the image started with the retired secrets still set; the runbook would not be needed"
    exit 1
  fi
  logs=$(docker logs "$APP" 2>&1 || true)
  echo "$logs" | grep -v '"level":30' | head -20
  for name in "${RETIRED[@]}"; do
    echo "$logs" | grep -q "$name" || { echo "::error::the refusal does not name $name"; exit 1; }
  done
  echo "Refused as expected, naming ${RETIRED[*]}."
  exit 0
fi

if ! healthy; then
  echo "::error::the image did not answer ${CHECK_PATH} as Fly runs it"
  docker logs "$APP" 2>&1 | tail -40
  exit 1
fi
health="${RUNNER_TEMP:-.tmp}/fly-boot-health.json"
cat "$health"
echo
jq -e '.auth == true' "$health" >/dev/null || { echo "::error::sign-in is not on"; exit 1; }
# The boot log says where objects go (the kind the file declares), never a bucket or a key.
docker logs "$APP" 2>&1 | grep '"msg":"object storage"' |
  jq -e --arg kind "$STORAGE_KIND" 'select(.storage == $kind)' >/dev/null ||
  { echo "::error::the demo did not open ${STORAGE_KIND} storage"; exit 1; }
echo "Healthy as Fly runs it."
