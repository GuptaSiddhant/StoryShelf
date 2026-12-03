---
"@storyshelf/app": patch
---

Fixed: the AWS module passes the RDS port to the app and db-init; Azure no longer pins :5432

`deploy/terraform/aws` now passes `aws_db_instance.port` to the `db-init` container (`PGPORT`) and
the app (`SHELF_DATABASE_IAM_PORT`) instead of assuming 5432, so an instance on another port works.
`deploy/terraform/azure` writes `DATABASE_URL` without a fixed `:5432`, so the server's own address
decides the port. An existing stack sees one new task definition (AWS) or one new Key Vault secret
version (Azure) on its next apply; the connection is unchanged (#1143).
