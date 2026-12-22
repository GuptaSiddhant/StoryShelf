# Emulated cloud tier (#1632): copied into a module inside the job. Hands the config file the module
# renders (SHELF_SERVER_CONFIG_JSON) to check-program.sh, which validates it with the image's own
# validator. A data source, so the check runs in the same apply as the mocked resources.
data "external" "config_check" {
  program = ["bash", "${path.module}/zz_config_check.sh"]
  query   = { json = jsonencode(local.server_config) }
}
