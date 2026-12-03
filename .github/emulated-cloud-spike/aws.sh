#!/usr/bin/env bash
# Spike #1143: AWS module on an emulator. Usage: aws.sh floci|localstack
# Steps: start emulator, apply examples/minimal, health, upload fixtures/storybook-10, destroy.
set -uo pipefail
EMU=$1
SPIKE_LABEL="AWS on ${EMU}"
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
spike_selected aws "$1" || { echo "not selected in spike-only"; exit 0; }
EX="$GITHUB_WORKSPACE/deploy/terraform/aws/examples/minimal"
MOD="$GITHUB_WORKSPACE/deploy/terraform/aws"
export AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1
export AWS_ENDPOINT_URL=http://localhost:4566
export TF_VAR_name=shelf-spike TF_IN_AUTOMATION=1

start_floci() {
  docker run -d --name floci -p 4566:4566 -p 80:80 -v /var/run/docker.sock:/var/run/docker.sock -u root \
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
  env -u AWS_ENDPOINT_URL lstk start || return 1
  curl -fsS http://localhost:4566/_localstack/info | jq '{version, edition, is_license_activated}'
}

tf() {
  if [ "$EMU" = localstack ]; then
    env -u AWS_ENDPOINT_URL lstk terraform "$@"
  else
    terraform "$@"
  fi
}

apply() {
  cd "$EX" || return 1
  if [ "$EMU" = floci ]; then cp "$HERE/aws/provider_override.tf" "$EX/"; fi
  cp "$HERE"/aws/module-*_override.tf "$HERE/aws/spike_variables.tf" "$MOD/"
  cp "$HERE/aws/spike_example.tf" "$HERE/aws/example-ca_override.tf" "$EX/"
  ls "$EX" "$MOD" | grep -i override
  tf init -input=false -no-color && tf apply -input=false -auto-approve -no-color
}

# The emulator's RDS certificate chain, read from the endpoint (Postgres STARTTLS); the last
# certificate is the CA the app is told to trust. Then apply again so the task gets it.
apply_ca() {
  local endpoint chain
  endpoint=$(state_value aws_db_instance.main[0] endpoint)
  [ -n "$endpoint" ] || return 1
  echo "db endpoint: ${endpoint}"
  chain=$(openssl s_client -starttls postgres -connect "$endpoint" -showcerts </dev/null 2>/dev/null |
    awk '/BEGIN CERTIFICATE/{c=""} {c=c $0 "\n"} /END CERTIFICATE/{last=c} END{printf "%s", last}')
  [ -n "$chain" ] || { echo "no certificate from ${endpoint}"; return 1; }
  printf '%b' "$chain" | openssl x509 -noout -subject -issuer -ext subjectAltName 2>&1
  export TF_VAR_spike_database_ca
  TF_VAR_spike_database_ca=$(printf '%b' "$chain")
  cd "$EX" && tf apply -input=false -auto-approve -no-color
}

health() {
  local dns url
  dns=$(state_value aws_lb.main dns_name)
  url=$(cd "$EX" && terraform output -raw url)
  echo "url output: ${url}; alb dns: ${dns}"
  health_candidates "$url" "http://${dns}:4566"
}

upload() {
  admin_token_from_state "$EX" admin_token || return 1
  upload_fixture "$(cat "$RUNNER_TEMP/base")" "$(cat "$RUNNER_TEMP/token")" "$TF_VAR_image_version"
}

destroy() {
  cd "$EX" && tf destroy -input=false -auto-approve -no-color
}

rc=0
start_log_tap
step "pre-pull the app and db-init images" prepull "ghcr.io/guptasiddhant/storyshelf:${TF_VAR_image_version}" "public.ecr.aws/docker/library/postgres:16-alpine@sha256:1d5b02d3a9941fbd52437db4107f8c52d6297dac553ca1e5c299ebb3756b4857" || rc=1
case "$EMU" in
  floci) step "start floci" start_floci || rc=1 ;;
  localstack) step "start LocalStack (lstk)" start_localstack || rc=1 ;;
esac
if [ "$rc" -eq 0 ]; then
  step "1. terraform apply" apply || rc=1
  [ "$rc" -eq 0 ] && { step "1b. second apply with the emulator's database CA" apply_ca || rc=1; }
  if [ "$rc" -eq 0 ]; then
    step "2. boot + GET /api/v1/health" health || rc=1
    [ "$rc" -eq 0 ] && { step "3. upload storybook-10 to a passing build" upload || rc=1; }
  fi
  dump_docker
  dump_log_tap
  step "4. terraform destroy" destroy || rc=1
fi
summary
exit "$rc"
