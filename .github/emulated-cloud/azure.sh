#!/usr/bin/env bash
# Emulated cloud tier (#1143, #1580), Azure on floci-az: apply deploy/terraform/azure/examples/minimal
# up to the Container App, the Blob suite, destroy. Run from the repository root with Docker and
# sudo (the emulator CA and /etc/hosts); no token.
#
# The Container App is left out: floci-az never readies its replica, runs no init containers (so
# db-init cannot create the app role) and injects no managed identity (#1580). Booting stays live-only.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
ROOT="$(cd "$HERE/../.." && pwd)"
EX="$ROOT/deploy/terraform/azure/examples/minimal"
FLOCI_AZ_IMAGE="floci/floci-az@sha256:2fd1b14fb921e5039c81cb4faa1ae6d8c2cb4610c32ac1defc5f3cee8a394cfe"
APP='module.storyshelf.azurerm_container_app.app'
export TF_VAR_name=shelf-emulated TF_IN_AUTOMATION=1

# Who listens on the Azure ports: printed before the start and again if it fails (#1697).
port_holders() {
  echo "listeners on 443 and 80:"
  sudo ss -ltnp '( sport = :443 or sport = :80 )'
}

# TLS on (the provider needs HTTPS metadata) with its CA trusted, and a user-defined network as
# floci-az documents for its sidecars.
start_floci_az() {
  mkdir -p "$RUNNER_TEMP/floci-az"
  docker network create floci-net >/dev/null || return 1
  port_holders
  # Published on 127.0.0.1 only, where /etc/hosts and localhost point: some runner VMs listen on
  # 127.0.0.2:443 (outbound-proxy, actions/runner-images#15496), which blocks a bind on 0.0.0.0.
  docker run -d --name floci-az --network floci-net \
    -p 127.0.0.1:4577:4577 -p 127.0.0.1:443:4577 -p 127.0.0.1:80:4577 \
    -v /var/run/docker.sock:/var/run/docker.sock -v "$RUNNER_TEMP/floci-az:/app/data" \
    -e FLOCI_AZ_SERVICES_DOCKER_NETWORK=floci-net -e FLOCI_AZ_TLS_ENABLED=true \
    -e FLOCI_AZ_SERVICES_CONTAINER_APPS_MOCKED=false "$FLOCI_AZ_IMAGE" || {
    port_holders
    return 1
  }
  for _ in $(seq 1 60); do
    curl -fsS http://localhost:4577/_floci/tls-cert -o "$RUNNER_TEMP/floci-az.crt" 2>/dev/null && break
    sleep 2
  done
  [ -s "$RUNNER_TEMP/floci-az.crt" ] || return 1
  sudo cp "$RUNNER_TEMP/floci-az.crt" /usr/local/share/ca-certificates/floci-az.crt || return 1
  sudo update-ca-certificates >/dev/null || return 1
  curl -fsS "https://localhost:4577/metadata/endpoints?api-version=2022-09-01" >/dev/null
}

# The data-plane names (Key Vault, storage account) hold a random suffix: make it first, then point
# their real Azure hostnames at the emulator, as floci-az documents.
hosts_for_floci() {
  local suffix alnum kv sa h
  terraform apply -input=false -auto-approve -no-color -target=module.storyshelf.random_string.suffix || return 1
  suffix=$(state_value "$EX" 'random_string.suffix' result)
  alnum=${TF_VAR_name//-/}
  kv="${alnum:0:12}-kv-${suffix}"
  sa="${alnum:0:14}${suffix}"
  for h in "${kv}.vault.azure.net" "${sa}.blob.core.windows.net" "${sa}.queue.core.windows.net" \
    "${sa}.table.core.windows.net" "${sa}.file.core.windows.net" "${sa}.dfs.core.windows.net"; do
    echo "127.0.0.1 ${h}" | sudo tee -a /etc/hosts >/dev/null
  done
}

# Every managed resource the plan would create, except the Container App and what only it needs.
apply() {
  local targets
  cp "$HERE/azure/provider_override.tf" "$EX/" || return 1
  cd "$EX" && terraform init -input=false -no-color || return 1
  hosts_for_floci || return 1
  terraform plan -input=false -no-color -out="$RUNNER_TEMP/azure.plan" >/dev/null || return 1
  targets=$(terraform show -json "$RUNNER_TEMP/azure.plan" |
    jq -r --arg app "$APP" '.resource_changes[] | select(.mode == "managed" and .address != $app) | "-target=\(.address)"')
  echo "applying $(echo "$targets" | wc -l) resources; left out: ${APP}"
  # shellcheck disable=SC2086 # one -target per line
  terraform apply -input=false -auto-approve -no-color $targets
}

# floci-az's Blob endpoint, with the Azurite-style development account (its documented well-known key).
blob_suite() {
  local conn
  conn="DefaultEndpointsProtocol=https;AccountName=devstoreaccount1;AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;BlobEndpoint=https://localhost:4577/devstoreaccount1;"
  export NODE_EXTRA_CA_CERTS="$RUNNER_TEMP/floci-az.crt"
  (cd "$ROOT/packages/storage" && AZURE_STORAGE_CONNECTION="$conn" node --input-type=module -e '
    import { BlobServiceClient } from "@azure/storage-blob";
    const c = BlobServiceClient.fromConnectionString(process.env.AZURE_STORAGE_CONNECTION);
    await c.getContainerClient("blob-suite").createIfNotExists();') || return 1
  cd "$ROOT/packages/storage" &&
    EMULATED_CLOUD=1 AZURE_STORAGE_CONNECTION="$conn" \
      LIVE_AZURE_CONTAINER=blob-suite nubx vitest run src/azure
}

destroy() {
  cd "$EX" && terraform destroy -input=false -auto-approve -no-color
}

rc=0
start_log_tap
step "start floci-az" start_floci_az || rc=1
if [ "$rc" -eq 0 ]; then
  step "apply (all but the Container App)" apply || rc=1
  step "Blob suite" blob_suite || rc=1
  [ "$rc" -eq 0 ] || dump_logs
  step "destroy" destroy || rc=1
fi
summary "Azure on floci-az"
exit "$rc"
