# Emulated cloud tier (#1143): copied into deploy/terraform/aws inside the job.
# The rds-iam preset verifies the server against Amazon's RDS roots; the emulator's certificate
# chains to its own CA, so the app also gets that CA as `database.ca` and verify-full stays on.
# Otherwise identical to local.database_config in compute.tf.
locals {
  database_config = jsondecode(local.create_database ? jsonencode(merge({
    kind   = "postgres-rds-iam"
    host   = aws_db_instance.main[0].address
    port   = aws_db_instance.main[0].port
    user   = local.database_user
    name   = local.database_name
    region = var.region
  }, var.emulated_database_ca == "" ? {} : { ca = var.emulated_database_ca })) : "{}")
}
