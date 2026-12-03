#!/usr/bin/env bash
# Spike #1143: Azure module on an emulator. Usage: azure.sh floci|localstack
set -uo pipefail
EMU=$1
SPIKE_LABEL="Azure on ${EMU}"
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"
spike_selected azure "$1" || { echo "not selected in spike-only"; exit 0; }
EX="$GITHUB_WORKSPACE/deploy/terraform/azure/examples/minimal"
MOD="$GITHUB_WORKSPACE/deploy/terraform/azure"
export TF_VAR_name=shelf-spike TF_IN_AUTOMATION=1

start_floci() {
  mkdir -p "$RUNNER_TEMP/floci-az"
  # A user-defined network, as floci-az documents: on the default bridge its sidecars' names
  # (the Postgres host it reports) do not resolve from the app's replica.
  docker network create floci-net >/dev/null || return 1
  docker run -d --name floci-az --network floci-net -e FLOCI_AZ_SERVICES_DOCKER_NETWORK=floci-net -p 4577:4577 -p 443:4577 -p 80:4577 \
    -v /var/run/docker.sock:/var/run/docker.sock -v "$RUNNER_TEMP/floci-az:/app/data" \
    -e FLOCI_AZ_TLS_ENABLED=true -e FLOCI_AZ_SERVICES_CONTAINER_APPS_MOCKED=false -e FLOCI_AZ_SERVICES_CONTAINER_APPS_INGRESS_TIMEOUT_SECONDS=300 "floci/floci-az:${FLOCI_AZ_TAG:-latest}" || return 1
  for _ in $(seq 1 60); do
    curl -fsS http://localhost:4577/_floci/tls-cert -o "$RUNNER_TEMP/floci-az.crt" 2>/dev/null && break
    sleep 2
  done
  [ -s "$RUNNER_TEMP/floci-az.crt" ] || return 1
  sudo cp "$RUNNER_TEMP/floci-az.crt" /usr/local/share/ca-certificates/floci-az.crt
  sudo update-ca-certificates >/dev/null
  export NODE_EXTRA_CA_CERTS="$RUNNER_TEMP/floci-az.crt"
  curl -fsS https://localhost:4577/metadata/endpoints?api-version=2022-09-01 | jq -c . | head -c 2000
  echo
}

start_localstack() {
  npm install -g @localstack/lstk >/dev/null 2>&1 || return 1
  lstk --version
  lstk --non-interactive --type azure start || lstk --non-interactive --type azure || return 1
  curl -fsS http://localhost:4566/_localstack/info | jq '{version, edition, is_license_activated}'
  lstk setup azure || true
  lstk az start-interception || return 1
  az account show --query '{name:name, id:id}' -o json
}

# The data-plane names (Key Vault, storage account) hold a random suffix; make it first, then point
# their real Azure hostnames at the emulator (floci-az documents this; LocalStack needs none).
hosts_for_floci() {
  terraform apply -input=false -auto-approve -no-color -target=module.storyshelf.random_string.suffix || return 1
  local suffix alnum kv sa
  suffix=$(terraform show -json | jq -r '.values.root_module.child_modules[].resources[] | select(.address=="module.storyshelf.random_string.suffix") | .values.result')
  alnum=${TF_VAR_name//-/}
  kv="${alnum:0:12}-kv-${suffix}"
  sa="${alnum:0:14}${suffix}"
  for h in "${kv}.vault.azure.net" "${sa}.blob.core.windows.net" "${sa}.queue.core.windows.net" \
    "${sa}.table.core.windows.net" "${sa}.file.core.windows.net" "${sa}.dfs.core.windows.net"; do
    echo "127.0.0.1 ${h}" | sudo tee -a /etc/hosts
  done
}

apply() {
  cd "$EX" || return 1
  cp "$HERE/azure/${EMU}_provider_override.tf" "$EX/"
  cp "$HERE"/azure/module-*_override.tf "$HERE/azure/spike_locals.tf" "$MOD/"
  terraform init -input=false -no-color || return 1
  if [ "$EMU" = floci ]; then hosts_for_floci || return 1; fi
  if [ "$EMU" = localstack ]; then localstack_admin_role || return 1; fi
  terraform apply -input=false -auto-approve -no-color
}

# Harness step L1 (LocalStack only): its flexible server ignores administrator_login/password (the
# server's superuser is its own ls_admin), so create the module's admin role with the Terraform
# password inside the emulator's Postgres. The password goes through the environment, never a log.
localstack_admin_role() {
  terraform apply -input=false -auto-approve -no-color \
    -target=module.storyshelf.azurerm_postgresql_flexible_server_database.shelf || return 1
  local pg pw
  pg=$(docker ps --format '{{.Names}}' | grep -m1 '^ls-pg-flexible-') || return 1
  pw=$(terraform show -json | jq -r '.values.root_module.child_modules[].resources[] | select(.address=="module.storyshelf.random_password.database[0]") | .values.result')
  echo "::add-mask::${pw}"
  # Does Terraform's administrator_password log in as shelf over TCP? (yes: the emulator honours it)
  if docker exec -e PGPASSWORD="$pw" "$pg" psql -h 127.0.0.1 -U shelf -d shelf -c 'select 1' >/dev/null 2>&1; then
    echo "L1 check: Terraform's administrator_password logs in as shelf: yes"
    return 0
  fi
  echo "L1 check: Terraform's administrator_password logs in as shelf: no; setting it"
  docker exec -e PW="$pw" "$pg" sh -c 'psql -v ON_ERROR_STOP=1 -U ls_admin -d postgres -v pw="$PW" <<SQL
ALTER ROLE shelf WITH LOGIN CREATEROLE PASSWORD :'"'"'pw'"'"';
ALTER DATABASE shelf OWNER TO shelf;
SQL'
}

health() {
  local url port
  url=$(cd "$EX" && terraform output -raw url)
  port=$([ "$EMU" = floci ] && echo 4577 || echo 4566)
  echo "url output: ${url}"
  # floci-az routes ingress by Host header on its own port: point the app's FQDN at it.
  if [ "$EMU" = floci ]; then echo "127.0.0.1 ${url#https://}" | sudo tee -a /etc/hosts; fi
  health_candidates "http://${url#https://}" "$url" "${url}:${port}" "http://${url#https://}:${port}"
}

upload() {
  admin_token_from_state "$EX" admin_token || return 1
  upload_fixture "$(cat "$RUNNER_TEMP/base")" "$(cat "$RUNNER_TEMP/token")" "$TF_VAR_image_version"
}

destroy() {
  cd "$EX" && terraform destroy -input=false -auto-approve -no-color
}

rc=0
start_log_tap
step "pre-pull the app and db-init images" prepull "ghcr.io/guptasiddhant/storyshelf:${TF_VAR_image_version}" "public.ecr.aws/docker/library/postgres@sha256:1d5b02d3a9941fbd52437db4107f8c52d6297dac553ca1e5c299ebb3756b4857" || rc=1
case "$EMU" in
  floci) step "start floci-az" start_floci || rc=1 ;;
  localstack) step "start LocalStack for Azure (lstk)" start_localstack || rc=1 ;;
esac
if [ "$rc" -eq 0 ]; then
  step "1. terraform apply" apply || rc=1
  if [ "$rc" -eq 0 ]; then
    step "2. boot + GET /api/v1/health" health || rc=1
    [ "$rc" -eq 0 ] && { step "3. upload storybook-10 to a passing build" upload || rc=1; }
  fi
  dump_docker
  dump_log_tap
  if [ "$EMU" = localstack ]; then
    echo "::group::Container App logs (db-init, app)"
    # Which side of the admin login diverges: compare hashes only, never print a value.
    want=$(cd "$EX" && terraform show -json | jq -r '.values.root_module.child_modules[].resources[] | select(.address=="module.storyshelf.random_password.database[0]") | .values.result' | sha256sum | cut -c1-12)
    pg=$(docker ps --format '{{.Names}}' | grep -m1 '^ls-pg-flexible-')
    if [ -n "$pg" ]; then
      echo "postgres container ${pg}; its POSTGRES_USER: $(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$pg" | sed -n 's/^POSTGRES_USER=//p')"
      got=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$pg" | sed -n 's/^POSTGRES_PASSWORD=//p' | sha256sum | cut -c1-12)
      echo "admin password: terraform and the postgres container match: $([ "$want" = "$got" ] && echo yes || echo no)"
    fi
    # LocalStack runs Container Apps on a k3d cluster: read the pods' own logs there.
    k3s=$(docker ps --format '{{.Names}}' | grep -m1 'k3d-aca-.*-server-0')
    if [ -n "$k3s" ]; then
      docker exec "$k3s" kubectl get pods -A -o wide 2>&1 | grep -v kube-system
      for ns in $(docker exec "$k3s" kubectl get ns --no-headers -o custom-columns=N:.metadata.name | grep '^aca-'); do
        for sec in $(docker exec "$k3s" kubectl get secret -n "$ns" --no-headers -o custom-columns=N:.metadata.name); do
          keys=$(docker exec "$k3s" kubectl get secret -n "$ns" "$sec" -o json | jq -r '.data | keys[]' 2>/dev/null | tr '\n' ' ')
          echo "secret ${ns}/${sec}: keys ${keys}"
          v=$(docker exec "$k3s" kubectl get secret -n "$ns" "$sec" -o json | jq -r '.data["database-admin-password"] // empty' | base64 -d 2>/dev/null | sha256sum | cut -c1-12)
          [ -n "$keys" ] && echo "  database-admin-password matches terraform: $([ "$v" = "$want" ] && echo yes || echo no)"
        done
      done
      # What db-init's PGPASSWORD resolves to: where it comes from, its length, whether it looks like a
      # Key Vault URL, and whether its hash matches Terraform's. Never the value.
      for pj in $(docker exec "$k3s" kubectl get pods -A -o json | jq -c '.items[] | select(.metadata.namespace|startswith("aca-")) | {ns:.metadata.namespace, env:[.spec.initContainers[]?.env[]? | select(.name=="PGPASSWORD")]}'); do
        ns=$(echo "$pj" | jq -r .ns)
        echo "$pj" | jq -c '.env[] | {name, source: (if .value then "literal" elif .valueFrom.secretKeyRef then ("secret " + .valueFrom.secretKeyRef.name + "/" + .valueFrom.secretKeyRef.key) else "other" end)}'
        ref=$(echo "$pj" | jq -r '.env[0].valueFrom.secretKeyRef // empty | "\(.name) \(.key)"')
        if [ -n "$ref" ]; then
          val=$(docker exec "$k3s" kubectl get secret -n "$ns" "${ref% *}" -o json | jq -r --arg k "${ref#* }" '.data[$k] // empty' | base64 -d 2>/dev/null)
        else
          val=$(echo "$pj" | jq -r '.env[0].value // empty')
        fi
        echo "PGPASSWORD: length ${#val}; looks like a Key Vault URL: $(case "$val" in https://*) echo yes;; *) echo no;; esac); matches terraform: $([ "$(printf '%s' "$val" | sha256sum | cut -c1-12)" = "$(printf '%s' "$(cd "$EX" && terraform show -json | jq -r '.values.root_module.child_modules[].resources[] | select(.address=="module.storyshelf.random_password.database[0]") | .values.result')" | sha256sum | cut -c1-12)" ] && echo yes || echo no)"
      done
      for pod in $(docker exec "$k3s" kubectl get pods -A --no-headers -o custom-columns=NS:.metadata.namespace,N:.metadata.name | grep -v kube-system | tr -s ' ' '/'); do
        for c in db-init app; do
          echo "----- ${pod} ${c}"
          docker exec "$k3s" kubectl logs -n "${pod%%/*}" "${pod#*/}" -c "$c" --tail 60 2>&1 | tail -60
        done
        docker exec "$k3s" kubectl describe pod -n "${pod%%/*}" "${pod#*/}" 2>&1 | sed -n '/^Events:/,$p' | tail -15
      done
    fi
    echo "::endgroup::"
  fi
  step "4. terraform destroy" destroy || rc=1
fi
summary
exit "$rc"
