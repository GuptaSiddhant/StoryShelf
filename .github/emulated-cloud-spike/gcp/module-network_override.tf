# Spike #1143: copied into deploy/terraform/gcp at job time, never committed there.
# Override 2: floci-gcp has no Service Networking, so Cloud SQL gets a public address instead of
# private services access (private IP stays a live-only check).
resource "google_compute_global_address" "private_services" {
  count = 0
}

resource "google_service_networking_connection" "private_services" {
  count = 0
}

resource "google_sql_database_instance" "main" {
  settings {
    tier              = var.database_tier
    disk_size         = var.database_disk_size_gb
    disk_autoresize   = true
    availability_type = "ZONAL"
    user_labels       = local.labels

    backup_configuration {
      enabled = true
    }

    ip_configuration {
      ipv4_enabled   = true
      ssl_mode       = "ENCRYPTED_ONLY"
      server_ca_mode = "GOOGLE_MANAGED_CAS_CA"
    }
  }
}
