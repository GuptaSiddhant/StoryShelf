#!/usr/bin/env bash
# Emulated cloud tier (#1143), AWS on floci: apply deploy/terraform/aws/examples/minimal, boot,
# health through the ALB, upload fixtures/storybook-10 to a passing build, the S3 suite, destroy.
# Run from the repository root with Docker; TF_VAR_image_version names the published image.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
ROOT="$(cd "$HERE/../.." && pwd)"
EX="$ROOT/deploy/terraform/aws/examples/minimal"
MOD="$ROOT/deploy/terraform/aws"
FLOCI_IMAGE="floci/floci@sha256:8e4febf54c41f18b68d7970e81143fea68ed5f50c54688fae0f23a122587a7b5"
export AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_REGION=us-east-1 AWS_DEFAULT_REGION=us-east-1
export AWS_ENDPOINT_URL=http://localhost:4566
export TF_VAR_name=shelf-emulated TF_IN_AUTOMATION=1

# floci serves ALB listeners on its own address, so its port 80 is published too.
start_floci() {
  docker run -d --name floci -p 4566:4566 -p 80:80 -v /var/run/docker.sock:/var/run/docker.sock \
    -u root "$FLOCI_IMAGE" || return 1
  for _ in $(seq 1 60); do
    aws sts get-caller-identity >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

apply() {
  cp "$HERE/aws/provider_override.tf" "$HERE/aws/database_ca_example.tf" \
    "$HERE/aws/database_ca_example_override.tf" "$EX/" || return 1
  cp "$HERE/aws/database_ca_module.tf" "$HERE/aws/database_ca_module_override.tf" "$MOD/" || return 1
  cd "$EX" && terraform init -input=false -no-color && terraform apply -input=false -auto-approve -no-color
}

# The emulator's RDS certificate chain, read from the endpoint (Postgres STARTTLS); its last
# certificate is the CA the app is told to trust. A second apply gives it to the task.
apply_database_ca() {
  local endpoint
  endpoint=$(state_value "$EX" 'aws_db_instance.main[0]' endpoint)
  [ -n "$endpoint" ] || return 1
  openssl s_client -starttls postgres -connect "$endpoint" -showcerts </dev/null 2>/dev/null |
    awk '/BEGIN CERTIFICATE/{c=""} {c=c $0 "\n"} /END CERTIFICATE/{last=c} END{printf "%s", last}' \
      >"$RUNNER_TEMP/database-ca.pem"
  openssl x509 -in "$RUNNER_TEMP/database-ca.pem" -noout -subject || return 1
  cd "$EX" && TF_VAR_emulated_database_ca="$(cat "$RUNNER_TEMP/database-ca.pem")" \
    terraform apply -input=false -auto-approve -no-color
}

health() {
  wait_health "$(cd "$EX" && terraform output -raw url)" 600
}

upload() {
  masked_state_value "$EX" random_password.admin_token result "$RUNNER_TEMP/token" || return 1
  upload_fixture "$(cd "$EX" && terraform output -raw url)" "$RUNNER_TEMP/token" "$TF_VAR_image_version"
}

s3_suite() {
  aws s3 mb s3://emulated-s3-suite >/dev/null || return 1
  cd "$ROOT/packages/storage" &&
    EMULATED_CLOUD=1 S3_BUCKET=emulated-s3-suite nubx vitest run src/s3
}

destroy() {
  cd "$EX" && terraform destroy -input=false -auto-approve -no-color
}

rc=0
start_log_tap
step "start floci" start_floci || rc=1
if [ "$rc" -eq 0 ]; then
  step "apply" apply || rc=1
  [ "$rc" -eq 0 ] && { step "apply with the emulator's database CA" apply_database_ca || rc=1; }
  [ "$rc" -eq 0 ] && { step "boot + GET /api/v1/health through the ALB" health || rc=1; }
  [ "$rc" -eq 0 ] && { step "upload storybook-10 to a passing build" upload || rc=1; }
  step "S3 suite" s3_suite || rc=1
  [ "$rc" -eq 0 ] || dump_logs
  step "destroy" destroy || rc=1
fi
summary "AWS on floci"
exit "$rc"
