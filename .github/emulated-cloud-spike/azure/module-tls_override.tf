# Spike #1143: copied into deploy/terraform/azure at job time, never committed there.
# Override Z1: the module verifies the database certificate against the system roots
# (verify-full, sslrootcert=system). An emulator's Postgres has no publicly signed certificate, so
# db-init and the app use sslmode=require (encrypted, unverified). Certificate checks stay live-only.
# Override Z2: LocalStack reports the flexible server's `fqdn` as `host:port` (real Azure: a bare
# hostname on 5432), so the host and the port are split here; a bare fqdn keeps 5432.
# (spike_db_host and spike_db_port are in spike_locals.tf: an override file only replaces names.)
locals {
  db_init_env = local.create_database ? {
    PGHOST     = local.spike_db_host
    PGPORT     = local.spike_db_port
    PGDATABASE = local.database_name
    PGUSER     = local.database_admin_user
    PGSSLMODE  = "require"
  } : {}
}

resource "azurerm_key_vault_secret" "database_url" {
  value = "postgresql://${local.database_app_user}:${random_password.database_app[0].result}@${local.spike_db_host}:${local.spike_db_port}/${local.database_name}?sslmode=require"
}
