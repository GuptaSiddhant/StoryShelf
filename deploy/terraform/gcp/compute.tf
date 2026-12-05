# Cloud Run: one service of identical copies. Every copy serves the app and consumes the capture
# queue in the database, and renders in the container (the image ships Chromium). The module
# deploys the published image and never builds one.
locals {
  use_remote_repo = var.image_repository == ""
  image = local.use_remote_repo ? (
    "${var.region}-docker.pkg.dev/${var.project_id}/${var.name}-ghcr/guptasiddhant/storyshelf:${var.image_version}"
  ) : "${var.image_repository}:${var.image_version}"

  secret_env = merge(
    {
      SHELF_SECRET         = google_secret_manager_secret.shelf_secret.secret_id
      SHELF_ADMIN_TOKEN    = google_secret_manager_secret.admin_token.secret_id
      SHELF_ADMIN_PASSWORD = google_secret_manager_secret.auth_password.secret_id
      DATABASE_URL         = local.create_database ? google_secret_manager_secret.database_url[0].secret_id : var.existing_database_url_secret_id
    },
    var.github_app_private_key_secret_id == "" ? {} : { SHELF_GITHUB_APP_PRIVATE_KEY = var.github_app_private_key_secret_id },
    var.gitlab_token_secret_id == "" ? {} : { SHELF_GITLAB_TOKEN = var.gitlab_token_secret_id },
    var.remote_browser_endpoint_secret_id == "" ? {} : { SHELF_REMOTE_BROWSER_ENDPOINT = var.remote_browser_endpoint_secret_id },
    var.remote_browser_endpoint_secret_id == "" || var.remote_browser_token_secret_id == "" ? {} : { SHELF_REMOTE_BROWSER_TOKEN = var.remote_browser_token_secret_id },
  )

  # Secret versions the service pins instead of "latest". A created database's URL is pinned, so a
  # new URL (the app role on upgrade, or a new password) rolls a new revision instead of waiting
  # for the next restart.
  secret_versions = local.create_database ? { DATABASE_URL = google_secret_manager_secret_version.database_url[0].version } : {}

  # The created database's CA (a public certificate, not a secret): the app verifies the server
  # certificate against it (`database.ca`), so the password is never sent to an unverified peer.
  database_config = local.create_database ? { ca = google_sql_database_instance.main[0].server_ca_cert[0].cert } : {}

  # One config file for the image (ADR 0056): the operator's `config` object, with the keys this
  # module derives from its own resources laid over it. Secrets never go in it; they are `secret_env`.
  server_config = merge(var.config, {
    publicBaseUrl        = local.public_base_url
    trustProxy           = try(var.config.trustProxy, 1)
    shutdownGraceSeconds = var.shutdown_grace_seconds
    storage              = { kind = "gcs", bucket = google_storage_bucket.storybook.name }
    database             = merge({ poolMax = 10 }, try(var.config.database, {}), local.database_config)
  })
}

# Cloud Run cannot pull from ghcr.io. A remote repository proxies the published image through
# Artifact Registry, so the module still deploys exactly the published bytes.
resource "google_artifact_registry_repository" "ghcr" {
  count = local.use_remote_repo ? 1 : 0

  project       = var.project_id
  location      = var.region
  repository_id = "${var.name}-ghcr"
  format        = "DOCKER"
  mode          = "REMOTE_REPOSITORY"
  description   = "Proxy of ghcr.io for the published StoryShelf image."
  labels        = local.labels

  remote_repository_config {
    docker_repository {
      custom_repository {
        uri = "https://ghcr.io"
      }
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_cloud_run_v2_service" "app" {
  project             = var.project_id
  name                = "${var.name}-app"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  deletion_protection = var.deletion_protection
  labels              = local.labels

  template {
    service_account = google_service_account.app.email
    labels          = local.labels

    scaling {
      # The queue consumers poll in the background: a copy must always exist, and CPU must stay
      # allocated between requests (cpu_idle = false), or captures stall.
      min_instance_count = var.min_instances
      max_instance_count = max(var.min_instances, var.max_instances)
    }

    dynamic "vpc_access" {
      for_each = local.use_vpc ? [1] : []

      content {
        egress = "PRIVATE_RANGES_ONLY"

        network_interfaces {
          network    = local.network
          subnetwork = local.subnetwork
        }
      }
    }

    containers {
      image = local.image

      ports {
        container_port = 3000
      }

      resources {
        cpu_idle = false
        limits = {
          cpu    = var.cpu
          memory = var.memory
        }
      }

      startup_probe {
        http_get {
          path = "/api/v1/health"
        }

        period_seconds    = 5
        failure_threshold = 24
      }

      env {
        name  = "GOOGLE_CLOUD_PROJECT"
        value = var.project_id
      }

      env {
        name  = "SHELF_SERVER_CONFIG_JSON"
        value = jsonencode(local.server_config)
      }

      dynamic "env" {
        for_each = local.secret_env

        content {
          name = env.key

          value_source {
            secret_key_ref {
              secret  = env.value
              version = lookup(local.secret_versions, env.key, "latest")
            }
          }
        }
      }
    }
  }

  # The service account must be able to read the secrets, the secrets must have a version, and
  # db-init must have created the app role, before the first revision starts.
  depends_on = [
    google_cloud_run_v2_job.db_init,
    google_secret_manager_secret_iam_member.app,
    google_storage_bucket_iam_member.app,
    google_secret_manager_secret_version.shelf_secret,
    google_secret_manager_secret_version.admin_token,
    google_secret_manager_secret_version.auth_password,
    google_secret_manager_secret_version.database_url,
    google_artifact_registry_repository.ghcr,
  ]
}

# Anyone can reach the service; the app's sign-in gates it (the generated SHELF_ADMIN_PASSWORD, plus the
# break-glass SHELF_ADMIN_TOKEN), and the image refuses to boot without it.
resource "google_cloud_run_v2_service_iam_member" "public" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.app.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}
