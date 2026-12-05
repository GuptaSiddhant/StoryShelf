# Emulated cloud tier (#1143): copied into deploy/terraform/azure/examples/minimal inside the job.
# Points azurerm at floci-az: ARM metadata over HTTPS on :4577 (the emulator CA is trusted by the
# job) and the seeded dev app as the service principal.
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
      # floci-az answers 404 on the deleted-vault purge (#1580); destroy leaves the soft-deleted vault.
      purge_soft_delete_on_destroy = false
    }
  }
}
