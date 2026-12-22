# Emulated cloud tier (#1632): copied into deploy/terraform/aws/examples/minimal inside the job.
module "storyshelf" {
  image_repository = var.image_repository
}
