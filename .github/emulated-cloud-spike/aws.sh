#!/usr/bin/env bash
# Spike #1143: AWS module on an emulator. Usage: aws.sh floci|localstack
# Steps: start emulator, apply examples/minimal, health, upload fixtures/storybook-10, destroy.
set -uo pipefail
EMU=$1
SPIKE_LABEL="AWS on ${EMU}"
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
EX="$GITHUB_WORKSPACE/deploy/terraform/aws/examples/minimal"
MOD="$GITHUB_WORKSPACE/deploy/terraform/aws"
export AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1
export AWS_ENDPOINT_URL=http://localhost:4566
export TF_VAR_name=shelf-spike TF_IN_AUTOMATION=1

start_floci() {
  docker run -d --name floci -p 4566:4566 -v /var/run/docker.sock:/var/run/docker.sock -u root \
    "floci/floci:${FLOCI_TAG:-latest}" &&
    for _ in $(seq 1 60); do
      aws sts get-caller-identity >/dev/null 2>&1 && return 0
      sleep 2
    done
  return 1
}

# LOCALSTACK_AUTH_TOKEN is in this process's environment only for this function's caller step.
start_localstack() {
  npm install -g @localstack/lstk >/dev/null 2>&1 || return 1
  lstk --version
  lstk start || return 1
  curl -fsS http://localhost:4566/_localstack/info | jq '{version, edition, is_license_activated}'
}

tf() {
  if [ "$EMU" = localstack ]; then
    lstk terraform "$@"
  else
    terraform "$@"
  fi
}

apply() {
  cd "$EX" || return 1
  if [ "$EMU" = floci ]; then cp "$HERE/aws/provider_override.tf" "$EX/"; fi
  for f in "$HERE"/aws/module-*_override.tf; do [ -e "$f" ] && cp "$f" "$MOD/"; done
  ls "$EX" "$MOD" | grep -i override
  tf init -input=false -no-color && tf apply -input=false -auto-approve -no-color
}

# The ALB's own name first; then the emulator's edge with :4566; then the task container directly.
find_base() {
  local dns url
  dns=$(cd "$EX" && terraform output -raw alb_dns_name 2>/dev/null)
  url=$(cd "$EX" && terraform output -raw url 2>/dev/null)
  echo "url output: ${url}; alb dns: ${dns}"
  for candidate in "$url" "http://${dns}:4566"; do
    if wait_health "$candidate" 60; then echo "$candidate" >"$RUNNER_TEMP/base"; return 0; fi
  done
  return 1
}

health() {
  local deadline=$(($(date +%s) + 900))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    find_base && return 0
    for id in $(docker ps -q --filter "ancestor=ghcr.io/guptasiddhant/storyshelf:${TF_VAR_image_version}"); do
      ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$id" | awk '{print $1}')
      if [ -n "$ip" ] && wait_health "http://${ip}:3000" 10; then
        echo "ALB route did not answer; reached the task container directly"
        echo "http://${ip}:3000" >"$RUNNER_TEMP/base"
        return 0
      fi
    done
    docker ps --format '{{.Image}} {{.Status}} {{.Names}}'
  done
  return 1
}

upload() {
  local arn token
  arn=$(cd "$EX" && terraform output -raw admin_token_secret_arn) || return 1
  token=$(aws secretsmanager get-secret-value --secret-id "$arn" --query SecretString --output text) || return 1
  echo "::add-mask::${token}"
  upload_fixture "$(cat "$RUNNER_TEMP/base")" "$token" "$TF_VAR_image_version"
}

destroy() {
  cd "$EX" && tf destroy -input=false -auto-approve -no-color
}

rc=0
case "$EMU" in
  floci) step "start floci" start_floci || rc=1 ;;
  localstack) step "start LocalStack (lstk)" start_localstack || rc=1 ;;
esac
if [ "$rc" -eq 0 ]; then
  step "1. terraform apply" apply || rc=1
  if [ "$rc" -eq 0 ]; then
    step "2. boot + GET /api/v1/health" health || rc=1
    [ "$rc" -eq 0 ] && { step "3. upload storybook-10 to a passing build" upload || rc=1; }
  fi
  dump_docker
  step "4. terraform destroy" destroy || rc=1
fi
summary
exit "$rc"
