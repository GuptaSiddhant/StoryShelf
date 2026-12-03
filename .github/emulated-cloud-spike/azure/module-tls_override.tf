# Spike #1143: copied into deploy/terraform/azure at job time, never committed there.
# Override Z1: the module verifies the database certificate against the system roots
# (verify-full, sslrootcert=system). An emulator's Postgres has no publicly signed certificate, so
# db-init and the app use sslmode=require (encrypted, unverified). Certificate checks stay live-only.
locals {
  db_init_env = local.create_database ? {
    PGHOST     = azurerm_postgresql_flexible_server.main[0].fqdn
    PGDATABASE = local.database_name
    PGUSER     = local.database_admin_user
    PGSSLMODE  = "require"
  } : {}
}

resource "azurerm_key_vault_secret" "database_url" {
  value = "postgresql://${local.database_app_user}:${random_password.database_app[0].result}@${azurerm_postgresql_flexible_server.main[0].fqdn}:5432/${local.database_name}?sslmode=require"
}
