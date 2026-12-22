# Emulated cloud tier (#1632): copied into deploy/terraform/aws/examples/minimal inside the job.
# Lets the job point the module at an image other than ghcr.io (the candidate in a local registry).
variable "image_repository" {
  type    = string
  default = "ghcr.io/guptasiddhant/storyshelf"
}
