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
    docker logs --tail 150 "$id" 2>&1 | sed -E 's/(token|secret|password)([^ ]*)[=:] *[^ ]+/\1\2=<redacted>/Ig'
  done
  echo "::endgroup::"
}

# health_candidates <url...>: for up to 15 minutes, try each URL the cloud should answer on, then
# fall back to the app container's own address (recorded as a routing gap). Writes the winner to
# $RUNNER_TEMP/base.
health_candidates() {
  local deadline=$(($(date +%s) + 900)) candidate id ip
  while [ "$(date +%s)" -lt "$deadline" ]; do
    for candidate in "$@"; do
      if wait_health "$candidate" 20 -k; then
        echo "$candidate" >"$RUNNER_TEMP/base"
        return 0
      fi
    done
    for id in $(docker ps -q --filter "ancestor=ghcr.io/guptasiddhant/storyshelf:${TF_VAR_image_version}"); do
      for ip in $(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$id"); do
        if wait_health "http://${ip}:3000" 5; then
          echo "::warning::the cloud's own URL did not answer; reached the app container at ${ip}:3000"
          echo "http://${ip}:3000" >"$RUNNER_TEMP/base"
          return 0
        fi
      done
    done
    docker ps -a --format '{{.Image}} {{.Status}} {{.Names}}'
  done
  return 1
}

# admin_token_from_state <dir> <random_password name>: masks the generated admin token and writes it
# to $RUNNER_TEMP/token (never to stdout).
admin_token_from_state() {
  local token
  token=$(cd "$1" && terraform show -json | jq -r --arg a "module.storyshelf.random_password.$2" \
    '.values.root_module.child_modules[].resources[] | select(.address==$a) | .values.result') || return 1
  [ -n "$token" ] && [ "$token" != null ] || return 1
  echo "::add-mask::${token}"
  printf '%s' "$token" >"$RUNNER_TEMP/token"
}

# state_value <address in the module> <attribute>: one attribute from the example's state.
state_value() {
  (cd "$EX" && terraform show -json) | jq -r --arg a "module.storyshelf.$1" --arg k "$2" \
    '.values.root_module.child_modules[].resources[] | select(.address==$a) | .values[$k] // empty'
}

# Jobs not listed in spike-only (one "<cloud> <arg>" per line) record a skip, so an iteration
# reruns only what changed. An empty or missing file runs everything.
spike_selected() {
  local only="$HERE/spike-only"
  [ -s "$only" ] || return 0
  grep -qx "$1 $2" "$only"
}

# start_log_tap: in the background, follow every container that starts (the emulators remove
# failed replicas, taking their logs with them) into $RUNNER_TEMP/clogs/<name>.log.
start_log_tap() {
  mkdir -p "$RUNNER_TEMP/clogs"
  (
    docker events --filter type=container --filter event=start --format '{{.Actor.ID}} {{.Actor.Attributes.name}}' |
      while read -r id name; do
        docker logs -f "$id" >"$RUNNER_TEMP/clogs/${name}.log" 2>&1 &
      done
  ) &
}

# dump_log_tap: the tail of every tapped container log, secrets redacted.
dump_log_tap() {
  echo "::group::tapped container logs"
  for f in "$RUNNER_TEMP"/clogs/*.log; do
    [ -e "$f" ] || continue
    echo "----- $(basename "$f")"
    tail -60 "$f" | sed -E 's/(token|secret|password)([^ ]*)[=:] *[^ ]+/\1\2=<redacted>/Ig'
  done
  echo "::endgroup::"
}

# prepull <images...>: warm the Docker cache so an emulator's start timeout measures the app, not
# the registry (the image is about 1 GB).
prepull() {
  for image in "$@"; do docker pull -q "$image" || return 1; done
}
