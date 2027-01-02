# Shared helpers for the emulated cloud tier (#1143). Sourced by aws.sh, azure.sh and gcp.sh.
# Never prints a token: values read from an emulator or the state are masked before use.

# Outside Actions (a local run) the runner's paths default to the repository and its .tmp/.
LIB_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export RUNNER_TEMP="${RUNNER_TEMP:-$LIB_ROOT/.tmp/emulated-cloud}"
export GITHUB_WORKSPACE="${GITHUB_WORKSPACE:-$LIB_ROOT}"
mkdir -p "$RUNNER_TEMP"
RESULTS="$RUNNER_TEMP/emulated-results.md"
: >"$RESULTS"

# step <name> <command...>: run, time and record pass/fail; returns the command's status.
step() {
  local name=$1 start rc
  shift
  echo "::group::${name}"
  start=$(date +%s)
  "$@"
  rc=$?
  echo "::endgroup::"
  local verdict=pass
  [ "$rc" -eq 0 ] || verdict="FAIL (exit ${rc})"
  echo "| ${name} | ${verdict} | $(($(date +%s) - start)) s |" | tee -a "$RESULTS"
  return "$rc"
}

# summary <title>: the step table in the job summary.
summary() {
  {
    echo "### $1"
    echo
    echo "| Step | Result | Wall time |"
    echo "|---|---|---|"
    cat "$RESULTS"
    echo
  } >>"${GITHUB_STEP_SUMMARY:-/dev/stdout}"
}

# variable_default <variables.tf> <name>: a Terraform variable's string default.
variable_default() {
  sed -n "/^variable \"$2\"/,/^}/s/^ *default *= *\"\(.*\)\"\$/\1/p" "$1"
}

# image_pull_failed <floci container>: succeeds, naming the image, once floci gave up on an ECS task
# because it could not pull one (after its own attempts).
image_pull_failed() {
  local log="$RUNNER_TEMP/floci-pulls.log"
  docker logs "$1" >"$log" 2>&1
  awk '
    /ImageCacheService\] Pulling image: / { sub(/.*Pulling image: /, ""); pending = $0; next }
    /ImageCacheService\] Image pulled successfully: / { pending = ""; next }
    pending != "" && /Failed to start ECS task / {
      sub(/.*Failed to start ECS task [^ ]*: /, "")
      print "::error::floci could not pull " pending ": " $0
      found = 1
      exit
    }
    END { exit !found }
  ' "$log"
}

# start_event_record <file>: record the daemon's image pulls and container starts.
start_event_record() {
  : >"$1"
  docker events --filter type=image --filter type=container --filter event=pull --filter event=start \
    --format '{{if eq .Type "image"}}image pull {{.Actor.ID}}{{else}}container start {{.Actor.Attributes.image}}{{end}}' \
    >"$1" 2>&1 &
}

# wait_health <base url> <seconds> [give-up command...]: poll until /api/v1/health answers 200, or
# until the command succeeds.
wait_health() {
  local base=$1 deadline=$(($(date +%s) + $2)) body
  while [ "$(date +%s)" -lt "$deadline" ]; do
    if body=$(curl -fsS --max-time 5 "${base}/api/v1/health" 2>/dev/null); then
      echo "health from ${base}: ${body}"
      return 0
    fi
    if [ "$#" -gt 2 ] && "${@:3}"; then
      return 1
    fi
    sleep 10
  done
  echo "no healthy answer from ${base} within $2 s"
  return 1
}

# state_value <dir> <address in the module> <attribute>: one attribute from that directory's state.
state_value() {
  (cd "$1" && terraform show -json) | jq -r --arg a "module.storyshelf.$2" --arg k "$3" \
    '.values.root_module.child_modules[].resources[] | select(.address==$a) | .values[$k] // empty'
}

# masked_state_value <dir> <address> <attribute> <file>: like state_value, masked, written to a file.
masked_state_value() {
  local value
  value=$(state_value "$1" "$2" "$3")
  [ -n "$value" ] || return 1
  echo "::add-mask::${value}"
  printf '%s' "$value" >"$4"
}

# upload_fixture <base url> <token file> <cli version>: create a project, upload
# fixtures/storybook-10 and wait. A first build has no baseline, so a passing capture ends
# `reviewing` (exit 2 with --wait); the build must hold snapshots.
upload_fixture() {
  local base=$1 token code
  token=$(cat "$2")
  curl -fsS -X POST "${base}/api/v1/projects" -H "authorization: Bearer ${token}" \
    -H 'content-type: application/json' -d '{"name":"emulated"}' >/dev/null || return 1
  (
    cd "$GITHUB_WORKSPACE/fixtures/storybook-10" &&
      SHELF_TOKEN="$token" npx -y "storyshelf@$3" upload --url "$base" --slug emulated \
        --build-dir storybook-static --branch main --sha "${GITHUB_SHA:-abc1234}" --wait --timeout 15m
  )
  code=$?
  [ "$code" -eq 0 ] || [ "$code" -eq 2 ] || return "$code"
  curl -fsS "${base}/api/v1/projects/emulated/builds" -H "authorization: Bearer ${token}" |
    jq -e '(if type == "array" then . else (.builds // .items) end)[0] | (.snapshotCount > 0)' >/dev/null
}

# start_log_tap: follow every container that starts (an emulator removes failed ones, taking their
# logs with them) into $RUNNER_TEMP/clogs/<name>.log.
start_log_tap() {
  mkdir -p "$RUNNER_TEMP/clogs"
  (
    docker events --filter type=container --filter event=start \
      --format '{{.Actor.ID}} {{.Actor.Attributes.name}}' |
      while read -r id name; do
        docker logs -f "$id" >"$RUNNER_TEMP/clogs/${name}.log" 2>&1 &
      done
  ) &
}

# dump_logs: the tail of every container's log, secret-looking values redacted.
dump_logs() {
  echo "::group::container logs"
  docker ps -a --format '{{.Image}} {{.Status}} {{.Names}}'
  for f in "$RUNNER_TEMP"/clogs/*.log; do
    [ -e "$f" ] || continue
    echo "----- $(basename "$f" .log)"
    tail -80 "$f" | sed -E 's/(token|secret|password)([^ ]*)[=:] *[^ ]+/\1\2=<redacted>/Ig'
  done
  echo "::endgroup::"
}
