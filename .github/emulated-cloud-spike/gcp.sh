#!/usr/bin/env bash
# Spike #1143: GCP on floci-gcp. Usage: gcp.sh module|storage
#   module:  apply examples/minimal, health, upload, destroy
#   storage: the storage-gcs adapter suite (hermetic + the live file) against floci-gcp's GCS
set -uo pipefail
MODE=$1
SPIKE_LABEL="GCP on floci-gcp (${MODE})"
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
spike_selected gcp "$1" || { echo "not selected in spike-only"; exit 0; }
EX="$GITHUB_WORKSPACE/deploy/terraform/gcp/examples/minimal"
MOD="$GITHUB_WORKSPACE/deploy/terraform/gcp"
PROJECT=test-project
export TF_VAR_name=shelf-spike TF_VAR_project_id=$PROJECT TF_IN_AUTOMATION=1
export GOOGLE_OAUTH_ACCESS_TOKEN=fake-emulator-token

start_floci() {
  docker run -d --name floci-gcp -p 4588:4588 -v /var/run/docker.sock:/var/run/docker.sock \
    "floci/floci-gcp:${FLOCI_GCP_TAG:-latest}" || return 1
  for _ in $(seq 1 60); do
    curl -fsS "http://localhost:4588/storage/v1/b?project=${PROJECT}" >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

apply() {
  cd "$EX" || return 1
  cp "$HERE/gcp/provider_override.tf" "$EX/"
  for f in "$HERE"/gcp/module-*_override.tf; do cp "$f" "$MOD/"; done
  # Diagnostic: what Resource Manager v1 reports for the project (the provider reads lifecycleState).
  curl -fsS -X POST http://localhost:4588/v1/projects -H 'content-type: application/json' \
    -d "{\"projectId\":\"${PROJECT}\",\"name\":\"${PROJECT}\"}" | head -c 600
  echo
  curl -fsS "http://localhost:4588/v1/projects/${PROJECT}" | head -c 600
  echo
  terraform init -input=false -no-color || return 1
  if ! terraform apply -input=false -auto-approve -no-color; then
    echo "::group::provider requests for the project (TF_LOG=DEBUG)"
    TF_LOG=DEBUG terraform plan -input=false -no-color 2>&1 |
      grep -E 'Request|Response|HTTP/|Host:|projects/' | grep -iv 'authorization' | head -60
    echo "::endgroup::"
    return 1
  fi
}

health() {
  local uri
  uri=$(cd "$EX" && terraform show -json | jq -r '.values.root_module.child_modules[].resources[] | select(.address=="module.storyshelf.google_cloud_run_v2_service.app") | .values.uri')
  echo "Cloud Run uri: ${uri}"
  health_candidates "$uri"
}

upload() {
  admin_token_from_state "$EX" admin_token || return 1
  upload_fixture "$(cat "$RUNNER_TEMP/base")" "$(cat "$RUNNER_TEMP/token")" "$TF_VAR_image_version"
}

destroy() {
  cd "$EX" && terraform destroy -input=false -auto-approve -no-color
}

storage_suite() {
  curl -fsS -X POST "http://localhost:4588/storage/v1/b?project=${PROJECT}" \
    -H 'content-type: application/json' -d '{"name":"spike-gcs"}' | jq -c '{name, location}' || return 1
  cd "$GITHUB_WORKSPACE/packages/storage" &&
    LIVE_CLOUD=1 LIVE_GCS_BUCKET=spike-gcs GCP_PROJECT_ID=$PROJECT \
      STORAGE_EMULATOR_HOST=http://localhost:4588 nubx vitest run src/gcs
}

rc=0
start_log_tap
step "pre-pull the app and db-init images" prepull "ghcr.io/guptasiddhant/storyshelf:${TF_VAR_image_version}" "docker.io/library/postgres@sha256:1d5b02d3a9941fbd52437db4107f8c52d6297dac553ca1e5c299ebb3756b4857" || rc=1
step "start floci-gcp" start_floci || rc=1
if [ "$rc" -eq 0 ] && [ "$MODE" = storage ]; then
  step "storage-gcs suite (hermetic + live file)" storage_suite || rc=1
el[ "$rc" -eq 0 ] && case 1 in 1) ;; esac
if [ "$rc" -eq 0 ]; then
  step "1. terraform apply" apply || rc=1
  if [ "$rc" -eq 0 ]; then
    step "2. boot + GET /api/v1/health" health || rc=1
    [ "$rc" -eq 0 ] && { step "3. upload storybook-10 to a passing build" upload || rc=1; }
  fi
  dump_docker
  dump_log_tap
  step "4. terraform destroy" destroy || rc=1
fi
summary
exit "$rc"
