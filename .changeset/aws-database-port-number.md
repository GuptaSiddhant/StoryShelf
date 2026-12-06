---
"@storyshelf/app": patch
---

Fixed: AWS module passes database.port as a number

The AWS Terraform module wrote `database.port` into `SHELF_SERVER_CONFIG_JSON` as a string, so the image refused its config file and a default deploy never booted. It is a number again, and `terraform test` in `deploy/terraform/aws` now checks it.

Schema: none
