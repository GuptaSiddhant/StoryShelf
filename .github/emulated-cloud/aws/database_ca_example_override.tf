# Emulated cloud tier (#1143): copied into deploy/terraform/aws/examples/minimal inside the job.
module "storyshelf" {
  emulated_database_ca = var.emulated_database_ca
}
