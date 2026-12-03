# Spike #1143: copied into deploy/terraform/aws at job time, never committed there.
# Override A1: the module assumes RDS listens on 5432 (it never passes aws_db_instance.port).
# Emulators proxy RDS on another port (floci: 7001), so db-init gets PGPORT and the app
# SHELF_DATABASE_IAM_PORT. Otherwise identical to compute.tf.
# Override A2: the RDS IAM preset verifies the server against Amazon's RDS roots; an emulator's
# certificate chains to its own CA, so the app gets that CA as SHELF_DATABASE_CA (verification
# stays on). The script reads the CA from the endpoint after the first apply.
locals {
  database_environment = local.create_database ? concat([
    { name = "SHELF_DATABASE_IAM_HOST", value = aws_db_instance.main[0].address },
    { name = "SHELF_DATABASE_IAM_PORT", value = tostring(aws_db_instance.main[0].port) },
    { name = "SHELF_DATABASE_IAM_USER", value = local.database_user },
    { name = "SHELF_DATABASE_IAM_NAME", value = local.database_name },
    { name = "SHELF_DATABASE_IAM_REGION", value = var.region },
    ], var.spike_database_ca == "" ? [] : [{ name = "SHELF_DATABASE_CA", value = var.spike_database_ca }],
  ) : []

  db_init_container = local.create_database ? [{
    name      = "db-init"
    image     = var.database_init_image
    essential = false
    command   = ["sh", "-c", local.db_init_script]
    environment = [
      { name = "PGHOST", value = aws_db_instance.main[0].address },
      { name = "PGPORT", value = tostring(aws_db_instance.main[0].port) },
      { name = "PGDATABASE", value = local.database_name },
      { name = "PGSSLMODE", value = "require" },
    ]
    secrets = local.db_init_secrets
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "db-init"
      }
    }
  }] : []
}
