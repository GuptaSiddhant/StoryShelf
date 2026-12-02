# Spike #1143: shared helpers. Sourced by each cloud's script; records one row per step.
# Never prints a token: values read from an emulator are masked before use.

RESULTS="${RUNNER_TEMP:-.tmp}/spike-results.md"
: >"$RESULTS"

# step <name> <command...>: run, time and record pass/fail; returns the command's status.
step() {
  local name=$1
  shift
  local start end rc
  echo "::group::${name}"
  start=$(date +%s)
  "$@"
  rc=$?
  end=$(date +%s)
  echo "::endgroup::"
  local verdict=pass
  [ "$rc" -eq 0 ] || verdict="FAIL (exit ${rc})"
  echo "| ${name} | ${verdict} | $((end - start)) s |" | tee -a "$RESULTS"
  return "$rc"
}

summary() {
  {
    echo "### ${SPIKE_LABEL}"
    echo
    echo "| Step | Result | Wall time |"
    echo "|---|---|---|"
    cat "$RESULTS"
    echo
  } >>"${GITHUB_STEP_SUMMARY:-/dev/stdout}"
}

# wait_http <url> <seconds> [curl args...]: poll until /api/v1/health answers 200 with ok.
wait_health() {
  local base=$1 deadline=$(($(date +%s) + $2))
  shift 2
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if body=$(curl -fsS --max-time 5 "$@" "${base}/api/v1/health" 2>/dev/null); then
      echo "health from ${base}: ${body}"
      return 0
    fi
    sleep 10
  done
  return 1
}

# upload_fixture <base url> <admin token>: create a project, upload fixtures/storybook-10, wait.
# A first build has no baseline, so a passing capture ends `reviewing` (exit 2 with --wait).
upload_fixture() {
  local base=$1 token=$2 version=$3 code
  curl -fsS -X POST "${base}/api/v1/projects" -H "authorization: Bearer ${token}" \
    -H 'content-type: application/json' -d '{"name":"spike"}' >/dev/null || return 11
  (
    cd "$GITHUB_WORKSPACE/fixtures/storybook-10" &&
      SHELF_TOKEN="$token" npx -y "storyshelf@${version}" upload --url "$base" --slug spike \
        --build-dir storybook-static --branch main --sha abc1234 --wait --timeout 15m
  )
  code=$?
  curl -fsS "${base}/api/v1/projects/spike/builds" -H "authorization: Bearer ${token}" |
    jq -c '(if type == "array" then . else (.builds // .items) end)[0] | {status, snapshotCount}'
  [ "$code" -eq 0 ] || [ "$code" -eq 2 ]
}

# Containers the emulator started, and the tail of each one's log.
dump_docker() {
  echo "::group::docker containers and logs"
  docker ps -a --format '{{.ID}} {{.Image}} {{.Status}} {{.Names}} {{.Ports}}'
  for id in $(docker ps -aq); do
    echo "----- $(docker inspect -f '{{.Name}} {{.Config.Image}}' "$id")"
    docker logs --tail 60 "$id" 2>&1 | sed -E 's/(token|secret|password)([^ ]*)[=:] *[^ ]+/\1\2=<redacted>/Ig'
  done
  echo "::endgroup::"
}
