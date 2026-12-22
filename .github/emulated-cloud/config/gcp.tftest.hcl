# Emulated cloud tier (#1632): copied into deploy/terraform/gcp inside the job (never committed there).
# Applies the whole module on mocked providers, no cloud and no credentials, so the config file the
# module renders reaches dump.tf. The mocks give the few values the google provider validates.
mock_provider "google" {
  mock_resource "google_sql_database_instance" {
    defaults = {
      private_ip_address = "10.0.0.5"
      connection_name    = "emulated-project:us-central1:shelf"
      server_ca_cert     = [{ cert = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----" }]
    }
  }
  mock_resource "google_compute_network" {
    defaults = { id = "projects/emulated-project/global/networks/shelf", self_link = "https://www.googleapis.com/compute/v1/projects/emulated-project/global/networks/shelf" }
  }
}
mock_provider "google-beta" {}
mock_provider "random" {}
variables {
  name          = "test"
  project_id    = "emulated-project"
  image_version = "0.0.0"
}
run "render_config" {
  command = apply
}
