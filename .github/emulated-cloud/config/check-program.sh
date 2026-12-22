#!/usr/bin/env bash
# Emulated cloud tier (#1632): the `external` data source program (copied into a module as
# zz_config_check.sh). Reads {"json": "<config>"} on stdin, runs the candidate image's own validator
# over it (`storyshelf-server config print` loads the file exactly as `serve` does and refuses a bad
# one), and records that it ran. Prints the validator's refusal to stderr, which names key paths and
# never a value. CHECK_IMAGE and CHECK_MARKER come from the job's environment.
set -u
json=$(jq -r .json)
echo "$json" >"${CHECK_MARKER}.json"
if ! out=$(docker run --rm -e SHELF_SERVER_CONFIG_JSON="$json" "$CHECK_IMAGE" storyshelf-server config print 2>&1); then
  echo "the image refused the rendered config:" >&2
  echo "$out" >&2
  exit 1
fi
touch "$CHECK_MARKER"
echo '{}'
