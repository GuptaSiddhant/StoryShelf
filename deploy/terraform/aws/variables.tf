variable "name" {
  description = "Name prefix for every resource (lowercase letters, digits and hyphens)."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,19}$", var.name))
    error_message = "name must be 2-20 characters: lowercase letters, digits and hyphens, starting with a letter."
  }
}

variable "region" {
  description = "AWS region of every resource. It must match the provider's region."
  type        = string
  default     = "us-east-1"
}

variable "image_version" {
  description = "Version tag of the published image, e.g. \"0.12.0\" (without a leading v). Required: the module never deploys \"latest\"."
  type        = string

  validation {
    condition     = can(regex("^[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.-]+)?$", var.image_version))
    error_message = "image_version must be a release version such as 0.12.0."
  }
}

variable "image_repository" {
  description = "Registry path of the published image. Override it to pull from a mirror (for example a private ECR pull-through cache)."
  type        = string
  default     = "ghcr.io/guptasiddhant/storyshelf"
}

variable "vpc_id" {
  description = "Existing VPC id. Empty creates a new VPC. An existing VPC needs subnets tagged Tier=public (2+, different zones) and Tier=private (2+, different zones)."
  type        = string
  default     = ""
}

variable "domain_name" {
  description = "Public domain for the load balancer (Route 53 zone + ACM certificate). Empty leaves the load balancer HTTP-only."
  type        = string
  default     = ""
}

variable "allowed_cidr_blocks" {
  description = "IPv4 CIDR blocks allowed to reach the load balancer. Required, with no default, so exposure is always a decision: use your office or VPN ranges, or [\"0.0.0.0/0\"] to publish the app."
  type        = list(string)

  validation {
    condition     = length(var.allowed_cidr_blocks) > 0 && alltrue([for cidr in var.allowed_cidr_blocks : can(cidrhost(cidr, 0))])
    error_message = "allowed_cidr_blocks must list at least one valid IPv4 CIDR block."
  }
}

variable "allow_http" {
  description = "Serve plain HTTP when domain_name is empty. Off by default: without a domain the load balancer has no certificate, and passwords and session cookies would cross the network unencrypted. Turn it on only for a throwaway stack."
  type        = bool
  default     = false
}

variable "saml_metadata_url" {
  description = "SAML metadata URL for Cognito federation (Entra, Okta). Empty skips federation. Used only with enable_cognito."
  type        = string
  default     = ""
}

variable "task_cpu" {
  description = "Fargate task CPU units. Capture renders in the container, so keep at least 2048."
  type        = number
  default     = 2048
}

variable "task_memory" {
  description = "Fargate task memory in MiB."
  type        = number
  default     = 4096
}

variable "min_instances" {
  description = "Fewest identical app copies. Every copy serves the app and consumes the database queue (ADR 0006)."
  type        = number
  default     = 1

  validation {
    condition     = var.min_instances >= 1
    error_message = "min_instances must be at least 1."
  }
}

variable "max_instances" {
  description = "Most identical app copies. Equal to min_instances disables autoscaling."
  type        = number
  default     = 1

  validation {
    condition     = var.max_instances >= 1
    error_message = "max_instances must be at least 1."
  }
}

variable "shutdown_grace_seconds" {
  description = "How long a stopping copy drains running captures before it hands them back to the queue (config.shutdownGraceSeconds, set from this). The ECS stop timeout and the load balancer deregistration delay are set from it."
  type        = number
  default     = 30

  validation {
    condition     = var.shutdown_grace_seconds >= 5 && var.shutdown_grace_seconds <= 110
    error_message = "shutdown_grace_seconds must be 5-110 (Fargate allows a stop timeout of at most 120 seconds)."
  }
}

variable "existing_database_url_secret_arn" {
  description = "Secrets Manager ARN of a secret holding a postgres:// URL. When set, the module creates no database and passes the URL as DATABASE_URL; the network path to it is yours."
  type        = string
  default     = ""
}

variable "database_instance_class" {
  description = "RDS instance class, used only when the module creates the database."
  type        = string
  default     = "db.t4g.micro"
}

variable "database_allocated_storage" {
  description = "RDS storage in GiB, used only when the module creates the database."
  type        = number
  default     = 20
}

variable "deletion_protection" {
  description = "Protect the created database from deletion and keep a final snapshot; with false the bucket is also emptied on destroy. Turn it off for throwaway stacks."
  type        = bool
  default     = true
}

variable "database_backup_retention_days" {
  description = "Days RDS keeps automated backups (point-in-time recovery). The database holds baselines and reviews, so 0 (off) is refused."
  type        = number
  default     = 7

  validation {
    condition     = var.database_backup_retention_days >= 1 && var.database_backup_retention_days <= 35
    error_message = "database_backup_retention_days must be 1-35."
  }
}

variable "database_init_image" {
  description = "Image of the db-init container that creates the app's database user before the app starts (it needs psql). It receives the RDS master credentials, so the default is pinned by digest; pin a mirror by digest too."
  type        = string
  default     = "public.ecr.aws/docker/library/postgres:16-alpine@sha256:1d5b02d3a9941fbd52437db4107f8c52d6297dac553ca1e5c299ebb3756b4857"
}

variable "enable_cognito" {
  description = "Create the Cognito user pool, client and SHELF_OIDC_CLIENT_SECRET. Off by default: the image does not read OIDC yet, so they would be unused."
  type        = bool
  default     = false
}

variable "log_retention_days" {
  description = "CloudWatch log retention."
  type        = number
  default     = 30
}

variable "tags" {
  description = "Tags added to every resource that supports them."
  type        = map(string)
  default     = {}
}

# Git connections (ADR 0054, decision 9). The App ID, GitHub API URL, GitLab host and token expiry are
# plain configuration: `config.git`. The private key and the GitLab token are Secrets Manager secrets
# you create outside Terraform, so their values never enter configuration or state. Empty keeps a
# connection off.
variable "github_app_private_key_secret_arn" {
  description = "ARN of the Secrets Manager secret holding the GitHub App private key (PEM), passed as SHELF_GITHUB_APP_PRIVATE_KEY. Set with config.git.github.appId."
  type        = string
  default     = ""

  validation {
    condition     = (try(var.config.git.github.appId, "") == "") == (var.github_app_private_key_secret_arn == "")
    error_message = "Set both config.git.github.appId and github_app_private_key_secret_arn, or neither."
  }
}

variable "gitlab_token_secret_arn" {
  description = "ARN of the Secrets Manager secret holding a GitLab group or project access token (api scope), passed as SHELF_GITLAB_TOKEN. Empty leaves GitLab off. Set with config.git.gitlab.tokenExpires."
  type        = string
  default     = ""

  validation {
    condition     = (var.gitlab_token_secret_arn == "") == (try(var.config.git.gitlab.tokenExpires, "") == "")
    error_message = "Set both config.git.gitlab.tokenExpires and gitlab_token_secret_arn, or neither."
  }
}

# Remote browsers (ADR 0050): the entry (protocol, reach, engines, sessions, ...) is
# `config.remoteBrowsers`. The endpoint can carry a key, so both it and the token are Secrets Manager
# secrets you create outside Terraform: their values never enter configuration or state.
variable "remote_browser_endpoint_secret_arn" {
  description = "ARN of the Secrets Manager secret holding the remote browser's endpoint (ws(s)://...), passed as SHELF_REMOTE_BROWSER_ENDPOINT. Empty leaves remote browsers off (capture runs in the container). Set with a `config.remoteBrowsers` entry that declares protocol and reach."
  type        = string
  default     = ""

  validation {
    condition     = var.remote_browser_endpoint_secret_arn == "" || length(try(var.config.remoteBrowsers, [])) > 0
    error_message = "Set a config.remoteBrowsers entry (kind, protocol, reach) with remote_browser_endpoint_secret_arn."
  }
}

variable "remote_browser_token_secret_arn" {
  description = "ARN of the Secrets Manager secret holding the remote browser's access token, sent as a Bearer header and passed as SHELF_REMOTE_BROWSER_TOKEN. Optional (an endpoint can carry the key); needs the endpoint."
  type        = string
  default     = ""

  validation {
    condition     = var.remote_browser_token_secret_arn == "" || var.remote_browser_endpoint_secret_arn != ""
    error_message = "Set remote_browser_endpoint_secret_arn with remote_browser_token_secret_arn."
  }
}

variable "config" {
  description = <<-EOT
    The server's settings, as one object: the content of `storyshelf.server.jsonc` (ADR 0056), passed to
    the container as SHELF_SERVER_CONFIG_JSON. Keys follow https://storyshelf.dev/schema/server/ (the
    repository's config/storyshelf.server.schema.json), for example
    `{ retention = { purgeTtlDays = 30 }, capture = { concurrency = 2 } }`. The image validates it at
    boot and refuses an unknown key. The module sets `publicBaseUrl`, `trustProxy`, `shutdownGraceSeconds`,
    `storage` and `database` from its own resources when you do not (the last three always win).
    Secrets never go here: a key named like a secret (password, secret, token, privateKey) is refused.
  EOT
  type        = any
  default     = {}

  validation {
    condition     = can(keys(var.config))
    error_message = "config must be an object."
  }

  validation {
    condition = !can(keys(var.config)) || alltrue([
      for key in keys(var.config) : contains([
        "$schema",
        "publicBaseUrl",
        "dataDir",
        "trustProxy",
        "shutdownGraceSeconds",
        "storybookHosting",
        "outbound",
        "observability",
        "database",
        "storage",
        "auth",
        "branding",
        "capture",
        "imageEngine",
        "remoteBrowsers",
        "retention",
        "uploads",
        "builds",
        "serverTiming",
        "updateCheck",
        "ai",
        "notifications",
        "integrations",
        "design",
        "git",
      ], key)
    ])
    error_message = "config has a key the server does not read. See config/storyshelf.server.schema.json for the keys."
  }

  validation {
    condition     = !can(regex("(?i)(password|secret|token|privatekey)\"\\s*:", jsonencode(var.config)))
    error_message = "config must not hold a secret: a key ending in password, secret, token or privateKey is refused. Use the module's secret variables."
  }
}
