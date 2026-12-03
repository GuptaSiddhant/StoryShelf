# Emulated cloud tier (#1143): copied into deploy/terraform/azure/examples/minimal inside the job.
# Points azurerm at LocalStack for Azure; sign-in comes from the Azure CLI, which
# `lstk az start-interception` points at the emulator.
provider "azurerm" {
  metadata_host                   = "azure.localhost.localstack.cloud:4566"
  subscription_id                 = "00000000-0000-0000-0000-000000000000"
  use_cli                         = true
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
