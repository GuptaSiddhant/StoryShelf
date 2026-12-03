# Spike #1143: copied into deploy/terraform/aws at job time (a new variable, so not an override).
variable "spike_database_ca" {
  description = "The emulator's database CA (PEM), passed to the app as SHELF_DATABASE_CA. Empty: none."
  type        = string
  default     = ""
}
