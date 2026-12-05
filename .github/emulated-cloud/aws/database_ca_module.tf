# Emulated cloud tier (#1143): copied into deploy/terraform/aws inside the job (a new variable, so
# not an override file).
variable "emulated_database_ca" {
  description = "The emulator's database CA (PEM), given to the app as `database.ca` in its config file. Empty: none."
  type        = string
  default     = ""
}
