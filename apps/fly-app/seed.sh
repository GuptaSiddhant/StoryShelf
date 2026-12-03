#!/usr/bin/env bash
# Prepares the Fly demo through the public API (#1275). The demo shows one project, `storyshelf-ui`
# (the app's own Storybook, uploaded by app-storybook.yml). This script:
#   1. deletes the old seeded `demo-design-system` project (builds, baselines and stored files),
#      through the admin API; a no-op once it is gone;
#   2. makes sure `storyshelf-ui` exists, so the read-only demo account has a project to be a
#      viewer of;
#   3. creates the demo account `demo@storyshelf.js.org` (#1548) through the public API, so no
#      demo-only code runs in the server: an admin invite, accepted with the password, then a
#      `viewer` membership of `storyshelf-ui` only. It is read-only because the server lists the
#      email in SHELF_READ_ONLY_ACCOUNTS (a setting, not this script's business).
#
#   SHELF_URL=https://storyshelf.fly.dev SHELF_ADMIN_TOKEN=... SHELF_DEMO_VIEWER_PASSWORD=... \
#     apps/fly-app/seed.sh
#
# SHELF_DEMO_VIEWER_PASSWORD is a secret environment variable of this step only: it is read by jq
# from the environment and sent in a request body on stdin, so it is never echoed, never in a URL
# and never in a process's arguments. Without it step 3 is skipped. A re-run converges: the account
# is invited again (which sets the password to the secret's current value, so rotating it is a
# redeploy), and the membership is an upsert.
set -euo pipefail

: "${SHELF_URL:?}" "${SHELF_ADMIN_TOKEN:?}"
DEMO_EMAIL=demo@storyshelf.js.org
OLD_SLUG=demo-design-system
UI_SLUG=storyshelf-ui
# Scratch files (the invite page's headers, the demo account's session cookie) live here, removed on exit.
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
AUTH=(-H "Authorization: Bearer $SHELF_ADMIN_TOKEN" -H "content-type: application/json")

# Prints the HTTP status of a request; only the status decides what happens next.
status_of() { curl -sS -o /dev/null -w '%{http_code}' "${AUTH[@]}" "$@"; }

# 1. The old seeded project. Only 200 (delete it) and 404 (already gone) are expected.
code="$(status_of "$SHELF_URL/api/v1/projects/$OLD_SLUG")"
case "$code" in
  200)
    echo "Deleting the old seeded project '$OLD_SLUG'."
    curl -fsS "${AUTH[@]}" -X DELETE "$SHELF_URL/api/v1/projects/$OLD_SLUG" -o /dev/null
    ;;
  404) ;;
  *) echo "::error::GET /projects/$OLD_SLUG answered '$code'"; exit 1 ;;
esac

# 2. The demo project.
code="$(status_of "$SHELF_URL/api/v1/projects/$UI_SLUG")"
case "$code" in
  200) ;;
  404)
    echo "Creating the '$UI_SLUG' project."
    curl -fsS "${AUTH[@]}" -X POST "$SHELF_URL/api/v1/projects" -o /dev/null \
      -d '{"name":"StoryShelf UI","gitRepository":"GuptaSiddhant/StoryShelf","gitDefaultBranch":"main","requireVerifiedDefault":false}'
    ;;
  *) echo "::error::GET /projects/$UI_SLUG answered '$code'"; exit 1 ;;
esac

# 3. The demo account: an invite (admin API), its acceptance with the password, a viewer membership.
# The invite link carries the single-use invite token (not the password); it is read, never printed.
demo_account() {
  local invite link path id token csrf headers jar body code user_id
  headers="$TMP/headers"; jar="$TMP/cookies"
  invite="$(curl -fsS "${AUTH[@]}" -X POST "$SHELF_URL/api/v1/admin/invites" \
    -d "{\"email\":\"$DEMO_EMAIL\",\"name\":\"Demo viewer\",\"role\":\"member\"}")"
  link="$(jq -r '.link' <<<"$invite")"
  # With a confirmed public origin the link is absolute; the request goes to SHELF_URL either way.
  case "$link" in
    /*) path="$link" ;;
    *) path="/${link#http*://*/}" ;;
  esac
  id="${path#/auth/invites/}"; id="${id%%\?*}"
  token="${path#*token=}"
  # The invite page's response header carries the CSRF token the accept form must send back.
  curl -fsS -D "$headers" -o /dev/null "$SHELF_URL$path"
  csrf="$(awk 'tolower($1)=="x-csrf-token:" {print $2}' "$headers" | tr -d '\r')"
  [ -n "$csrf" ] || { echo "::error::the invite page sent no CSRF token"; exit 1; }
  # The body goes to curl on stdin, the password read by jq from the environment.
  body="$(CSRF="$csrf" TOKEN="$token" jq -rn \
    '"token=\(env.TOKEN)&csrf_token=\(env.CSRF | @uri)&password=\(env.SHELF_DEMO_VIEWER_PASSWORD | @uri)&confirm=\(env.SHELF_DEMO_VIEWER_PASSWORD | @uri)"')"
  # printf is a shell builtin, so the body is on no process's command line; it adds no newline.
  code="$(printf '%s' "$body" | curl -sS -o /dev/null -w '%{http_code}' -c "$jar" -X POST \
    --data-binary @- -H 'content-type: application/x-www-form-urlencoded' \
    "$SHELF_URL/auth/invites/$id")"
  case "$code" in
    302|303) ;;
    *) echo "::error::accepting the demo account's invite answered '$code'"; exit 1 ;;
  esac
  # Accepting signs the account in: its session names the user id, for the membership.
  user_id="$(curl -fsS -b "$jar" "$SHELF_URL/api/auth/get-session" | jq -r '.user.id // empty')"
  [ -n "$user_id" ] || { echo "::error::the demo account has no session after its invite"; exit 1; }
  curl -fsS "${AUTH[@]}" -X POST "$SHELF_URL/api/v1/projects/$UI_SLUG/members" -o /dev/null \
    -d "{\"userId\":\"$user_id\",\"role\":\"viewer\"}"
  echo "The demo account $DEMO_EMAIL is a viewer of '$UI_SLUG'."
}

if [ -n "${SHELF_DEMO_VIEWER_PASSWORD:-}" ]; then
  demo_account
else
  echo "SHELF_DEMO_VIEWER_PASSWORD is not set; skipping the demo account."
fi

echo "Demo project is up to date."
