#!/usr/bin/env bash
# Seeds a running StoryShelf instance for the nightly ZAP scan (#1652): one project, one project
# API token and one published build, all through the public API and the workspace CLI (no new
# production code path). The server must run with sign-in on (SHELF_ADMIN_PASSWORD, SHELF_SECRET),
# the way .github/workflows/security-scan.yml boots it. The seed signs in as that admin, so the
# token belongs to a user (a token minted with SHELF_ADMIN_TOKEN has no owner and cannot upload).
#
#   ZAP_BASE_URL=http://localhost:4320 ZAP_ADMIN_EMAIL=admin@example.com ZAP_ADMIN_PASSWORD=... \
#     ZAP_TOKEN_FILE=.tmp/zap/token bash scripts/zap/seed.sh
#
# ZAP_BASE_URL must be the server's own origin (sign-in checks Origin). The project token is written
# to ZAP_TOKEN_FILE and, with ZAP_COOKIE_FILE, the session's Cookie header to that file (both mode
# 600), never printed. Only ever point this at an instance you started
# yourself: never a live deployment.
set -euo pipefail

cd "$(dirname "$0")/../.."

: "${ZAP_BASE_URL:?}" "${ZAP_ADMIN_EMAIL:?}" "${ZAP_ADMIN_PASSWORD:?}" "${ZAP_TOKEN_FILE:?}"
BASE="${ZAP_BASE_URL%/}"
SLUG="zap-scan"
WORK="$(mktemp -d)"
STORYBOOK="$WORK/storybook-static"
JAR="$WORK/cookies"
SESSION=(-b "$JAR" -H "Origin: $BASE" -H 'content-type: application/json')
trap 'rm -rf "$WORK"' EXIT

fail() { echo "::error::zap-seed: $*"; exit 1; }

for _ in $(seq 1 30); do
  curl -fsS --max-time 5 "$BASE/api/v1/health" >/dev/null 2>&1 && break
  sleep 2
done
curl -fsS --max-time 10 "$BASE/api/v1/health" >/dev/null || fail "the server never became healthy"

umask 077
jq -n --arg email "$ZAP_ADMIN_EMAIL" --arg password "$ZAP_ADMIN_PASSWORD" '{$email, $password}' \
  | curl -fsS -c "$JAR" -H "Origin: $BASE" -H 'content-type: application/json' -X POST \
    "$BASE/api/auth/sign-in/email" --data-binary @- >/dev/null || fail "could not sign in"

curl -fsS "${SESSION[@]}" -X POST "$BASE/api/v1/projects" -d "{\"name\":\"$SLUG\"}" >/dev/null \
  || fail "could not create the project"

mkdir -p "$(dirname "$ZAP_TOKEN_FILE")" "$STORYBOOK"
curl -fsS "${SESSION[@]}" -X POST "$BASE/api/v1/projects/$SLUG/tokens" -d '{"name":"zap-scan"}' \
  | jq -er .token >"$ZAP_TOKEN_FILE" || fail "could not create the project token"

# A minimal built Storybook: one docs-less story, enough for the catalog, the published files and
# the component pages to have something to serve.
cat >"$STORYBOOK/index.json" <<'JSON'
{"v":5,"entries":{"example-button--primary":{"type":"story","id":"example-button--primary","name":"Primary","title":"Example/Button","importPath":"./src/Button.stories.ts","tags":["story"]}}}
JSON
cat >"$STORYBOOK/iframe.html" <<'HTML'
<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Storybook</title></head><body><div id="storybook-root"><button type="button">Primary</button></div></body></html>
HTML
cat >"$STORYBOOK/index.html" <<'HTML'
<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Storybook</title></head><body><iframe src="iframe.html" title="preview"></iframe></body></html>
HTML

SHELF_TOKEN="$(cat "$ZAP_TOKEN_FILE")" nub ./packages/cli/src/index.ts upload --url "$BASE" \
  --slug "$SLUG" --sha 0123456789abcdef0123456789abcdef01234567 --branch main \
  --build-dir "$STORYBOOK" --full >/dev/null || fail "the upload failed"

# Published: the build's Storybook files are served to a signed-in viewer (publishing is
# independent of capture, so a capture that fails on a runner without Chromium does not matter).
build="$(curl -fsS "${SESSION[@]}" "$BASE/api/v1/projects/$SLUG/builds" | jq -r '.[0].id // empty')"
[ -n "$build" ] || fail "the upload recorded no build"
for _ in $(seq 1 30); do
  curl -fsS -o /dev/null "${SESSION[@]}" "$BASE/projects/$SLUG/storybook/build/$build/index.json" \
    && published=1 && break
  sleep 2
done
[ "${published:-0}" = 1 ] || fail "the build was never published"

# The signed-in session, as one Cookie header value, for the UI scan. curl marks HttpOnly cookies
# with a `#HttpOnly_` prefix on the domain, so those lines are cookies, not comments.
if [ -n "${ZAP_COOKIE_FILE:-}" ]; then
  mkdir -p "$(dirname "$ZAP_COOKIE_FILE")"
  sed 's/^#HttpOnly_//' "$JAR" | awk -F '\t' 'NF == 7 && $1 !~ /^#/ { printf "%s%s=%s", sep, $6, $7; sep = "; " }' \
    >"$ZAP_COOKIE_FILE"
  [ -s "$ZAP_COOKIE_FILE" ] || fail "the sign-in set no session cookie"
fi

echo "zap-seed OK: project $SLUG, one project token, one published build on :${BASE##*:}"
