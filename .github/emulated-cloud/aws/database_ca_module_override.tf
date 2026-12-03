# Emulated cloud tier (#1143): copied into deploy/terraform/aws inside the job.
# The rds-iam preset verifies the server against Amazon's RDS roots; the emulator's certificate
# chains to its own CA, so the app also gets that CA as SHELF_DATABASE_CA and verify-full stays on.
# Otherwise identical to local.database_environment in compute.tf.
locals {
  database_environment = local.create_database ? concat([
    { name = "SHELF_DATABASE_IAM_HOST", value = aws_db_instance.main[0].address },
    { name = "SHELF_DATABASE_IAM_PORT", value = tostring(aws_db_instance.main[0].port) },
    { name = "SHELF_DATABASE_IAM_USER", value = local.database_user },
    { name = "SHELF_DATABASE_IAM_NAME", value = local.database_name },
    { name = "SHELF_DATABASE_IAM_REGION", value = var.region },
    ], var.emulated_database_ca == "" ? [] : [{ name = "SHELF_DATABASE_CA", value = var.emulated_database_ca }],
  ) : []
}
