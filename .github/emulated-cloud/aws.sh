#!/usr/bin/env bash
# Emulated cloud tier (#1143), AWS on floci: apply deploy/terraform/aws/examples/minimal, boot,
# health through the ALB, upload fixtures/storybook-10 to a passing build, the S3 suite, destroy.
# Run from the repository root with Docker. TF_VAR_image_version names the published image; with
# CANDIDATE_IMAGE (a local docker tag) set, the job serves that image from a registry on the runner
# instead (#1632): nothing is pushed anywhere else. CLI_VERSION is the published CLI that uploads.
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

# floci serves ALB listeners on its own address, so its port 80 is published too. By default floci
# pulls a task's image even when the daemon has it; prefer-cached makes it use the preloaded one.
start_floci() {
  docker run -d --name floci -p 4566:4566 -p 80:80 -v /var/run/docker.sock:/var/run/docker.sock \
    -e FLOCI_SERVICES_ECS_IMAGE_PULL_BEHAVIOR=prefer-cached -u root "$FLOCI_IMAGE" || return 1
  for _ in $(seq 1 60); do
    aws sts get-caller-identity >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

# The db-init image is the module's default, on public.ecr.aws, which limits anonymous pulls per
# address, and runners share addresses (#1710). Docker Hub serves the same official image under the
# same digest: pull it there and give it the module's name, so floci finds it locally. The module is
# not changed. A pull by digest is checked by the daemon, and nothing is kept between runs.
preload_database_init_image() {
  local name digest hub
  DB_INIT_IMAGE=$(variable_default "$MOD/variables.tf" database_init_image)
  case "$DB_INIT_IMAGE" in
    public.ecr.aws/docker/library/*:*@sha256:*) ;;
    *)
      echo "::error::database_init_image is '${DB_INIT_IMAGE}', not a digest-pinned official image on public.ecr.aws: update preload_database_init_image"
      return 1
      ;;
  esac
  name=${DB_INIT_IMAGE%@*}
  digest=${DB_INIT_IMAGE#*@}
  hub=${name#public.ecr.aws/docker/library/}
  hub=${hub%:*}
  docker info --format 'image store: {{.Driver}} {{.DriverStatus}}'
  docker pull -q "${hub}@${digest}" || return 1
  docker tag "${hub}@${digest}" "$name" || return 1
  # Only the containerd image store resolves a digest reference after a tag.
  docker image inspect "$DB_INIT_IMAGE" --format 'preloaded {{.Id}}' || {
    echo "::error::the Docker daemon does not resolve ${DB_INIT_IMAGE} after the preload"
    return 1
  }
}

# The daemon pulls task images, and it treats localhost:5000 as a plain-HTTP registry.
serve_candidate() {
  [ -n "${CANDIDATE_IMAGE:-}" ] || return 0
  docker run -d --name registry -p 5000:5000 registry:2 || return 1
  for _ in $(seq 1 30); do curl -fsS http://localhost:5000/v2/ >/dev/null 2>&1 && break; sleep 1; done
  docker tag "$CANDIDATE_IMAGE" localhost:5000/storyshelf:0.0.0-candidate || return 1
  docker push localhost:5000/storyshelf:0.0.0-candidate || return 1
  # Prove the daemon itself can pull what floci will be asked for.
  curl -fsS http://localhost:5000/v2/storyshelf/tags/list || return 1
  docker rmi localhost:5000/storyshelf:0.0.0-candidate >/dev/null || return 1
  docker pull localhost:5000/storyshelf:0.0.0-candidate >/dev/null || return 1
  export TF_VAR_image_repository=localhost:5000/storyshelf TF_VAR_image_version=0.0.0-candidate
  echo "serving the candidate image ${CANDIDATE_IMAGE} as ${TF_VAR_image_repository}:${TF_VAR_image_version}"
}

apply() {
  cp "$HERE/aws/provider_override.tf" "$HERE/aws/database_ca_example.tf" \
    "$HERE/aws/database_ca_example_override.tf" "$HERE/aws/image_example.tf" \
    "$HERE/aws/image_example_override.tf" "$EX/" || return 1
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
  wait_health "$(cd "$EX" && terraform output -raw url)" 600 image_pull_failed floci
}

# The preload only helps while floci uses it: the db-init container started from that image, and
# nothing was pulled, or asked for, from public.ecr.aws.
preloaded_image_was_used() {
  local events="$RUNNER_TEMP/docker-events.log"
  echo "images pulled during this run:"
  sed -n 's/^image pull /  /p' "$events"
  grep -q '^image pull ' "$events" || { echo "no pull was recorded, so the list proves nothing"; return 1; }
  if grep -q '^image pull public\.ecr\.aws/' "$events" ||
    docker logs floci 2>&1 | grep 'Pulling image: public\.ecr\.aws/'; then
    echo "::error::an image was pulled from public.ecr.aws"
    return 1
  fi
  # floci creates the container by image ID, which in the containerd store is the pinned digest.
  grep -qxF "container start ${DB_INIT_IMAGE#*@}" "$events" || {
    echo "::error::no container started from the preloaded ${DB_INIT_IMAGE}"
    return 1
  }
  echo "a container started from the preloaded ${DB_INIT_IMAGE}"
}

upload() {
  masked_state_value "$EX" random_password.admin_token result "$RUNNER_TEMP/token" || return 1
  upload_fixture "$(cd "$EX" && terraform output -raw url)" "$RUNNER_TEMP/token" "${CLI_VERSION:-$TF_VAR_image_version}"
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
start_event_record "$RUNNER_TEMP/docker-events.log"
step "preload the db-init image" preload_database_init_image || rc=1
[ "$rc" -eq 0 ] && { step "start floci" start_floci || rc=1; }
[ "$rc" -eq 0 ] && { step "serve the candidate image" serve_candidate || rc=1; }
if [ "$rc" -eq 0 ]; then
  step "apply" apply || rc=1
  [ "$rc" -eq 0 ] && { step "apply with the emulator's database CA" apply_database_ca || rc=1; }
  [ "$rc" -eq 0 ] && { step "boot + GET /api/v1/health through the ALB" health || rc=1; }
  [ "$rc" -eq 0 ] && { step "upload storybook-10 to a passing build" upload || rc=1; }
  step "S3 suite" s3_suite || rc=1
  [ "$rc" -eq 0 ] && { step "the preloaded db-init image was used" preloaded_image_was_used || rc=1; }
  [ "$rc" -eq 0 ] || dump_logs
  step "destroy" destroy || rc=1
fi
summary "AWS on floci"
exit "$rc"
