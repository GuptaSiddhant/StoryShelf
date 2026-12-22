#!/usr/bin/env bash
# Release gate (#1632): refuse to publish an image whose AWS emulated boot has not passed. The boot
# runs on a candidate image built in emulated-cloud.yml (a push to main that touches the image's
# inputs, the nightly, or a manual run), so the gate builds nothing: it looks for a passed
# `aws (floci, candidate image)` job on main whose commit has the same inputs as the release commit.
# Usage: release-gate.sh <release sha>. Needs `gh` (GH_TOKEN, actions: read), GITHUB_REPOSITORY and a
# full-history checkout.
set -uo pipefail
RELEASE_SHA=${1:?usage: release-gate.sh <release sha>}
JOB="aws (floci, candidate image)"
# What a boot depends on: the image, the config loader and the AWS module with its job.
INPUTS=(apps/server-image packages/core/src/server-settings deploy/terraform/aws .github/emulated-cloud)

runs=$(gh api "repos/${GITHUB_REPOSITORY}/actions/workflows/emulated-cloud.yml/runs?branch=main&per_page=30" \
  --jq '.workflow_runs[] | select(.status == "completed") | "\(.id) \(.head_sha)"') || {
  echo "::error::could not list the emulated cloud runs"
  exit 1
}

while read -r id sha; do
  [ -n "${id:-}" ] || continue
  passed=$(gh api "repos/${GITHUB_REPOSITORY}/actions/runs/${id}/jobs?per_page=100" \
    --jq "[.jobs[] | select(.name == \"${JOB}\" and .conclusion == \"success\")] | length") || continue
  [ "$passed" -gt 0 ] || continue
  if git diff --quiet "$sha" "$RELEASE_SHA" -- "${INPUTS[@]}" 2>/dev/null; then
    echo "AWS boot on the candidate image passed in run ${id} (${sha}); its inputs match ${RELEASE_SHA}."
    exit 0
  fi
done <<<"$runs"

echo "::error::no passed '${JOB}' job on main matches the release commit's image inputs (${INPUTS[*]})."
echo "::error::Run the 'Emulated cloud' workflow on main (workflow_dispatch), wait for it to pass, then re-run this release."
exit 1
