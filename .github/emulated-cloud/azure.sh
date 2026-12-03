#!/usr/bin/env bash
# Emulated cloud tier (#1143), Azure on LocalStack: apply deploy/terraform/azure/examples/minimal up
# to the Container App, the Blob suite, destroy. Run from the repository root with Docker and
# LOCALSTACK_AUTH_TOKEN in the environment (never printed).
#
# The Container App is left out: LocalStack hands a Key Vault-referenced secret to an init
# container as an empty value, so db-init cannot log in (#1143). Booting stays a live-only check.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
ROOT="$(cd "$HERE/../.." && pwd)"
EX="$ROOT/deploy/terraform/azure/examples/minimal"
LSTK_VERSION=1.5.1
APP='module.storyshelf.azurerm_container_app.app'
BLOB_GROUP=emulated-blob-suite
export TF_VAR_name=shelf-emulated TF_IN_AUTOMATION=1

# Only the edition and whether the license is active are printed, never the token.
start_localstack() {
  npm install -g "@localstack/lstk@${LSTK_VERSION}" >/dev/null 2>&1 || return 1
  lstk --non-interactive --type azure start || return 1
  curl -fsS http://localhost:4566/_localstack/info | jq -c '{version, edition, is_license_activated}'
  lstk setup azure || true
  lstk az start-interception || return 1
}

# Every managed resource the plan would create, except the Container App and what only it needs.
apply() {
  local targets
  cp "$HERE/azure/provider_override.tf" "$EX/" || return 1
  cd "$EX" && terraform init -input=false -no-color || return 1
  terraform plan -input=false -no-color -out="$RUNNER_TEMP/azure.plan" >/dev/null || return 1
  targets=$(terraform show -json "$RUNNER_TEMP/azure.plan" |
    jq -r --arg app "$APP" '.resource_changes[] | select(.mode == "managed" and .address != $app) | "-target=\(.address)"')
  echo "applying $(echo "$targets" | wc -l) resources; left out: ${APP}"
  # shellcheck disable=SC2086 # one -target per line
  terraform apply -input=false -auto-approve -no-color $targets
}

# A storage account of its own (the module's refuses shared keys), reached by connection string.
blob_suite() {
  local account conn
  account="shelfblob$(date +%s | tail -c 7)"
  az group create -n "$BLOB_GROUP" -l eastus -o none || return 1
  az storage account create -n "$account" -g "$BLOB_GROUP" -l eastus --sku Standard_LRS -o none || return 1
  conn=$(az storage account show-connection-string -n "$account" -g "$BLOB_GROUP" -o tsv) || return 1
  echo "::add-mask::${conn}"
  az storage container create -n blob-suite --connection-string "$conn" -o none || return 1
  cd "$ROOT/packages/storage" &&
    EMULATED_CLOUD=1 AZURE_STORAGE_CONNECTION="$conn" LIVE_AZURE_CONTAINER=blob-suite \
      nubx vitest run src/azure
}

destroy() {
  az group delete -n "$BLOB_GROUP" --yes -o none 2>/dev/null || true
  cd "$EX" && terraform destroy -input=false -auto-approve -no-color
}

rc=0
start_log_tap
step "start LocalStack for Azure" start_localstack || rc=1
if [ "$rc" -eq 0 ]; then
  step "apply (all but the Container App)" apply || rc=1
  step "Blob suite" blob_suite || rc=1
  [ "$rc" -eq 0 ] || dump_logs
  step "destroy" destroy || rc=1
fi
summary "Azure on LocalStack"
exit "$rc"
