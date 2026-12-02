# Spike #1143: copied into deploy/terraform/gcp/examples/minimal at job time (floci-gcp).
# Paths follow floci-gcp's compatibility-tests/compat-terraform/provider.tf. Credentials come from
# GOOGLE_OAUTH_ACCESS_TOKEN (any value; floci-gcp ignores auth).
provider "google" {
  project               = var.project_id
  region                = var.region
  user_project_override = false

  artifact_registry_custom_endpoint  = "http://localhost:4588/v1/"
  cloud_billing_custom_endpoint      = "http://localhost:4588/v1/"
  cloud_run_v2_custom_endpoint       = "http://localhost:4588/v2/"
  compute_custom_endpoint            = "http://localhost:4588/compute/v1/"
  iam_custom_endpoint                = "http://localhost:4588/"
  resource_manager_custom_endpoint   = "http://localhost:4588/v1/"
  secret_manager_custom_endpoint     = "http://localhost:4588/v1/"
  service_networking_custom_endpoint = "http://localhost:4588/v1/"
  service_usage_custom_endpoint      = "http://localhost:4588/v1/"
  sql_custom_endpoint                = "http://localhost:4588/sql/v1beta4/"
  storage_custom_endpoint            = "http://localhost:4588/storage/v1/"
}

provider "google-beta" {
  project               = var.project_id
  region                = var.region
  user_project_override = false

  cloud_run_v2_custom_endpoint     = "http://localhost:4588/v2/"
  resource_manager_custom_endpoint = "http://localhost:4588/v1/"
  service_usage_custom_endpoint    = "http://localhost:4588/v1/"
}

# Override 1: Artifact Registry is not emulated; deploy the published image directly.
module "storyshelf" {
  image_repository = "ghcr.io/guptasiddhant/storyshelf"
}
