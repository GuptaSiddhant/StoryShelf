#!/usr/bin/env bash
# Emulated cloud tier (#1143), GCP on floci-gcp: the GCS suite only. The module stays live-only:
# under google provider 6.x the Cloud SQL resources need incompatible endpoint paths on floci-gcp,
# and its Cloud Run rejects env values from Secret Manager (#1143). Run from the repository root.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
ROOT="$(cd "$HERE/../.." && pwd)"
FLOCI_GCP_IMAGE="floci/floci-gcp@sha256:30ebee6fd89537e7be300a2d0111549c6c8a8bae5a3284ec95397db700d1f760"
PROJECT=emulated-project

start_floci_gcp() {
  docker run -d --name floci-gcp -p 4588:4588 "$FLOCI_GCP_IMAGE" || return 1
  for _ in $(seq 1 60); do
    curl -fsS "http://localhost:4588/storage/v1/b?project=${PROJECT}" >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

gcs_suite() {
  curl -fsS -X POST "http://localhost:4588/storage/v1/b?project=${PROJECT}" \
    -H 'content-type: application/json' -d '{"name":"emulated-gcs-suite"}' >/dev/null || return 1
  cd "$ROOT/packages/storage" &&
    EMULATED_CLOUD=1 LIVE_GCS_BUCKET=emulated-gcs-suite GCP_PROJECT_ID=$PROJECT \
      STORAGE_EMULATOR_HOST=http://localhost:4588 nubx vitest run src/gcs
}

rc=0
step "start floci-gcp" start_floci_gcp || rc=1
[ "$rc" -eq 0 ] && { step "GCS suite" gcs_suite || rc=1; }
summary "GCP on floci-gcp"
exit "$rc"
