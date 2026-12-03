# Spike #1143: copied into deploy/terraform/azure at job time (new names, so not an override).
locals {
  spike_db_parts = local.create_database ? split(":", azurerm_postgresql_flexible_server.main[0].fqdn) : []
  spike_db_host  = local.create_database ? local.spike_db_parts[0] : ""
  spike_db_port  = length(local.spike_db_parts) > 1 ? local.spike_db_parts[1] : "5432"
}
