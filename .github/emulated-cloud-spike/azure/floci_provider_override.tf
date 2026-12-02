# Spike #1143: copied into deploy/terraform/azure/examples/minimal at job time (floci-az only).
# floci-az serves the ARM metadata over HTTPS on :4577; credentials are the seeded dev app.
provider "azurerm" {
  environment                     = "stack"
  metadata_host                   = "localhost:4577"
  subscription_id                 = "00000000-0000-0000-0000-000000000001"
  tenant_id                       = "00000000-0000-0000-0000-000000000002"
  client_id                       = "11111111-1111-1111-1111-111111111111"
  client_secret                   = "floci-az-dev-secret"
  use_cli                         = false
  storage_use_azuread             = true
  resource_provider_registrations = "none"

  features {
    resource_group {
      prevent_deletion_if_contains_resources = false
    }
    key_vault {
      purge_soft_delete_on_destroy = true
    }
  }
}
