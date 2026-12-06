# The config file the task hands the image (ADR 0056) is validated strictly, so every value must keep
# its type: `database.port` is a number, not "5432" (#1630). Mocked providers, no cloud and no
# credentials. Run with `terraform test` from this directory.
mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-east-1a", "us-east-1b"] }
  }
  mock_resource "aws_lb" {
    defaults = { arn = "arn:aws:iam::123456789012:mock" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:mock" }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
}

variables {
  name                = "test"
  image_version       = "0.0.0"
  allow_http          = true
  allowed_cidr_blocks = ["0.0.0.0/0"]
}

override_resource {
  target = aws_db_instance.main[0]
  values = {
    address = "db.example.internal"
    port    = 5432
    master_user_secret = [{
      secret_arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds-master"
    }]
  }
}

override_resource {
  target = aws_lb_target_group.app
  values = { arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/test/abc" }
}

run "database_port_is_a_number" {
  command = apply

  assert {
    condition = anytrue(flatten([
      for c in jsondecode(aws_ecs_task_definition.app.container_definitions) : [
        for e in c.environment :
        jsondecode(e.value).database.port == 5432 && can(regex("\"port\":5432[,}]", e.value))
        if e.name == "SHELF_SERVER_CONFIG_JSON"
      ]
    ]))
    error_message = "SHELF_SERVER_CONFIG_JSON must carry database.port as the number 5432"
  }
}
