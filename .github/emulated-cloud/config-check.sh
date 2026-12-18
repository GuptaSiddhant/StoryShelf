#!/usr/bin/env bash
# Emulated cloud tier (#1632): render a module's server config file on mocked providers and validate
# it with the candidate image's own validator. For the clouds that cannot boot here (Azure, GCP),
# so a type mistake like #1630 fails in every module, not only the one that boots.
# Usage: config-check.sh <azure|gcp>, from the repository root with Docker, Terraform and jq.
# CHECK_IMAGE is the local docker tag of the image to ask.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
CLOUD=${1:?usage: config-check.sh <azure|gcp>}
MOD="$(cd "$HERE/../.." && pwd)/deploy/terraform/$CLOUD"
: "${CHECK_IMAGE:?CHECK_IMAGE is the image to validate with}"
export CHECK_IMAGE CHECK_MARKER="$RUNNER_TEMP/config-check-$CLOUD.ok"
rm -f "$CHECK_MARKER"

# The validator must refuse a bad file, or a green run proves nothing.
validator_refuses_bad_config() {
  if docker run --rm -e SHELF_SERVER_CONFIG_JSON='{"database":{"port":"5432"}}' "$CHECK_IMAGE" \
    storyshelf-server config print >/dev/null 2>&1; then
    echo "the validator accepted database.port as a string"
    return 1
  fi
}

render_and_validate() {
  cp "$HERE/config/dump.tf" "$MOD/zz_config_dump.tf" || return 1
  cp "$HERE/config/check-program.sh" "$MOD/zz_config_check.sh" || return 1
  cp "$HERE/config/$CLOUD.tftest.hcl" "$MOD/config.tftest.hcl" || return 1
  cd "$MOD" && terraform init -input=false -no-color &&
    TF_IN_AUTOMATION=1 terraform test -no-color || return 1
  # The data source runs in the apply; its marker proves the validator really saw a config.
  [ -e "$CHECK_MARKER" ] || { echo "the validator never ran"; return 1; }
}

# The files go into the module for this check only: the job's own apply uses the same directory.
cleanup() { rm -rf "$MOD/zz_config_dump.tf" "$MOD/zz_config_check.sh" "$MOD/config.tftest.hcl"; }
trap cleanup EXIT

rc=0
step "the validator refuses a bad config" validator_refuses_bad_config || rc=1
step "render the ${CLOUD} config and validate it" render_and_validate || rc=1
summary "${CLOUD} config check"
exit "$rc"
