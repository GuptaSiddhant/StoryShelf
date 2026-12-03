# Emulated cloud tier (#1143): copied into deploy/terraform/aws/examples/minimal inside the job.
# Points the example's AWS provider at floci on :4566.
provider "aws" {
  region                      = var.region
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_metadata_api_check     = true
  skip_requesting_account_id  = true
  s3_use_path_style           = true

  endpoints {
    acm                    = "http://localhost:4566"
    applicationautoscaling = "http://localhost:4566"
    cloudwatchlogs         = "http://localhost:4566"
    cognitoidp             = "http://localhost:4566"
    ec2                    = "http://localhost:4566"
    ecs                    = "http://localhost:4566"
    elbv2                  = "http://localhost:4566"
    iam                    = "http://localhost:4566"
    rds                    = "http://localhost:4566"
    route53                = "http://localhost:4566"
    s3                     = "http://localhost:4566"
    secretsmanager         = "http://localhost:4566"
    sts                    = "http://localhost:4566"
  }
}
