#!/usr/bin/env bash
# Capture smoke for the product image (#1556): upload a built Storybook twice to a running server and
# assert the full capture path ran in the container: Chromium rendered the stories, axe-core checked
# them, and the image engine decoded, diffed and encoded the PNGs: sharp (opt-in, SHELF_IMAGE_ENGINE=sharp)
# or the default pngjs and pixelmatch (inlined, with the diff worker). Run it once per engine.
#
#   SMOKE_BASE_URL=http://127.0.0.1:3000 SMOKE_ADMIN_TOKEN=... SMOKE_BUILD_DIR=fixtures/storybook-10/storybook-static \
#     [SMOKE_CONTAINER=name SMOKE_IMAGE_ENGINE=sharp|pngjs] bash scripts/smoke-capture.sh
#
# Needs the workspace CLI built (`nubx turbo build --filter=storyshelf`). The server must run with
# `SHELF_ADMIN_TOKEN` (and `SHELF_IMAGE_ENGINE=sharp` for the sharp run, nothing for pngjs). With
# SMOKE_CONTAINER, the container's log must also name the engine in SMOKE_IMAGE_ENGINE (default sharp). The fixture's own failing stories are expected; the build is not.
set -euo pipefail

cd "$(dirname "$0")/.."

: "${SMOKE_BASE_URL:?}" "${SMOKE_ADMIN_TOKEN:?}" "${SMOKE_BUILD_DIR:?}"
BASE="${SMOKE_BASE_URL%/}"
SLUG="smoke-capture"
CLI="packages/cli/dist/index.js"
AUTH=(-H "Authorization: Bearer $SMOKE_ADMIN_TOKEN")
export SHELF_TOKEN="$SMOKE_ADMIN_TOKEN"
VARIANT="$(mktemp -d)"
trap 'rm -rf "$VARIANT"' EXIT

fail() { echo "::error::$*"; exit 1; }

curl -fsS "${AUTH[@]}" -H 'content-type: application/json' -X POST "$BASE/api/v1/projects" \
  -d "{\"name\":\"$SLUG\"}" >/dev/null

# Uploads a build directory under one commit and waits for the capture; prints the build id.
capture() {
  local sha="$1" dir="$2" out id status
  out="$(node "$CLI" upload --url "$BASE" --slug "$SLUG" --sha "$sha" \
    --branch main --build-dir "$dir" --full)"
  id="$(printf '%s\n' "$out" | sed -n 's/^ *Build: *//p')"
  [ -n "$id" ] || fail "no build id in the CLI output: $out"
  for _ in $(seq 1 90); do
    status="$(curl -fsS "${AUTH[@]}" "$BASE/api/v1/projects/$SLUG/builds/$id" | jq -r .status)"
    case "$status" in pending | capturing | comparing) sleep 2 ;; *) break ;; esac
  done
  case "$status" in
    reviewing | passed | approved | unchanged | changed) ;;
    *) fail "build $id ended as '$status', not a finished capture" ;;
  esac
  echo "$id"
}

snapshots() { curl -fsS "${AUTH[@]}" "$BASE/api/v1/projects/$SLUG/builds/$1/snapshots"; }

first="$(capture 0123456789abcdef0123456789abcdef01234567 "$SMOKE_BUILD_DIR")"

# Approving the first build makes it the baseline the second is compared against.
curl -fsS "${AUTH[@]}" -H 'content-type: application/json' -X POST \
  "$BASE/api/v1/projects/$SLUG/builds/$first/approve-all" -d '{}' >/dev/null

# The second build repaints one story's background, so its screenshot differs and the codec has two
# PNGs to decode and diff (identical files are matched by hash and never decoded).
changed="$(snapshots "$first" | jq -r '.[0].storyId')"
[ -n "$changed" ] && [ "$changed" != null ] || fail "build $first has no story to repaint"
cp -R "$SMOKE_BUILD_DIR/." "$VARIANT/"
patch="<script>document.documentElement.dataset.story=new URLSearchParams(location.search).get('id')</script><style>html[data-story=\"$changed\"] body{background:#fde047!important}</style>"
sed -i "s|</head>|${patch}</head>|" "$VARIANT/iframe.html"
second="$(capture fedcba9876543210fedcba9876543210fedcba98 "$VARIANT")"

count="$(snapshots "$first" | jq 'length')"
[ "$count" -gt 0 ] || fail "build $first produced no snapshot (Chromium did not render)"
snapshots "$first" | jq -e 'all(.[]; .screenshotPath != null)' >/dev/null \
  || fail "a snapshot of $first has no screenshot"
# The fixture's accessibility stories carry real violations: no finding at all means axe never ran.
snapshots "$first" | jq -e 'any(.[]; (.a11yViolations // []) | length > 0)' >/dev/null \
  || fail "no snapshot of $first has an axe finding (axe-core did not run)"
# The repainted story differs from its baseline: the image codec decoded both PNGs and diffed them.
snapshots "$second" | jq -e --arg id "$changed" 'any(.[]; .storyId == $id and (.diffPixels // 0) > 0)' >/dev/null \
  || fail "the repainted story $changed of $second shows no diff against its baseline"

if [ -n "${SMOKE_CONTAINER:-}" ]; then
  engine="${SMOKE_IMAGE_ENGINE:-sharp}"
  docker logs "$SMOKE_CONTAINER" 2>&1 | grep "\"imageEngine\":\"$engine\"" >/dev/null \
    || fail "the capture did not run on the $engine engine"
fi

echo "Capture smoke OK: $count snapshots rendered, axe findings recorded, repainted story diffed on :${BASE##*:}"
