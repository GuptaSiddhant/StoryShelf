/**
 * Generated from core's neutral tables (`packages/core/src/db/tables/`). Do not edit: change the
 * table, then run `nub packages/db/scripts/generate-ddl.ts`.
 */
export const GENERATED_DDL = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL CONSTRAINT projects_slug_key UNIQUE,
  git_repository TEXT,
  git_default_branch TEXT DEFAULT 'main' NOT NULL,
  pixel_threshold DOUBLE PRECISION DEFAULT 0.1 NOT NULL,
  max_diff_ratio DOUBLE PRECISION DEFAULT 0.01 NOT NULL,
  public_branch_regex TEXT,
  storybook_meta TEXT,
  execute_play BOOLEAN DEFAULT false NOT NULL,
  play_timeout_ms INTEGER DEFAULT 10000 NOT NULL,
  run_a11y BOOLEAN DEFAULT true NOT NULL,
  run_tests BOOLEAN DEFAULT false NOT NULL,
  switch_stories BOOLEAN DEFAULT false NOT NULL,
  strict_environment BOOLEAN DEFAULT false NOT NULL,
  detect_unstable BOOLEAN DEFAULT true NOT NULL,
  browser TEXT DEFAULT 'chromium' NOT NULL,
  viewports TEXT,
  browsers TEXT,
  modes_allowlist TEXT,
  automigrate BOOLEAN DEFAULT false NOT NULL,
  ai_profile TEXT,
  review_enabled BOOLEAN DEFAULT true NOT NULL,
  review_approvals INTEGER DEFAULT 1 NOT NULL,
  require_verified_default BOOLEAN DEFAULT true NOT NULL,
  storybook_url_ttl_seconds INTEGER,
  component_owners TEXT,
  cancel_superseded BOOLEAN DEFAULT true NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL CONSTRAINT users_email_key UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  role TEXT DEFAULT 'member' NOT NULL,
  last_login_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  password_hash TEXT,
  display_name_override TEXT,
  auth_provider TEXT DEFAULT 'oidc' NOT NULL,
  disabled BOOLEAN DEFAULT false NOT NULL
);
CREATE TABLE IF NOT EXISTS project_members (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT DEFAULT 'viewer' NOT NULL,
  source TEXT DEFAULT 'manual' NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT project_members_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT project_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS project_members_project_user_idx ON project_members (project_id, user_id);
CREATE TABLE IF NOT EXISTS project_group_mappings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  group_name TEXT NOT NULL,
  role TEXT DEFAULT 'viewer' NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT project_group_mappings_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS project_group_mappings_project_group_idx ON project_group_mappings (project_id, group_name);
CREATE TABLE IF NOT EXISTS project_links (
  id TEXT PRIMARY KEY,
  downstream_id TEXT NOT NULL,
  upstream_id TEXT NOT NULL,
  package_name TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT project_links_downstream_id_fkey FOREIGN KEY (downstream_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT project_links_upstream_id_fkey FOREIGN KEY (upstream_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS project_links_downstream_package_idx ON project_links (downstream_id, package_name);
CREATE TABLE IF NOT EXISTS builds (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  git_sha TEXT NOT NULL,
  git_branch TEXT NOT NULL,
  is_default BOOLEAN DEFAULT false NOT NULL,
  branch_verified TEXT,
  author_email TEXT,
  author_name TEXT,
  message TEXT,
  public BOOLEAN DEFAULT false NOT NULL,
  status TEXT DEFAULT 'pending' NOT NULL,
  retention_state TEXT DEFAULT 'available' NOT NULL,
  snapshot_count INTEGER DEFAULT 0 NOT NULL,
  changed_count INTEGER DEFAULT 0 NOT NULL,
  approved_count INTEGER DEFAULT 0 NOT NULL,
  rejected_count INTEGER DEFAULT 0 NOT NULL,
  inherited_count INTEGER DEFAULT 0 NOT NULL,
  affected_only BOOLEAN DEFAULT true NOT NULL,
  baseline_sha TEXT,
  changed_files TEXT,
  affected_import_paths TEXT,
  test_results TEXT,
  capture_generation INTEGER DEFAULT 0 NOT NULL,
  review_cycle INTEGER DEFAULT 0 NOT NULL,
  review_requested_cycle INTEGER,
  capture_job_id TEXT,
  skipped_from_build_id TEXT,
  superseded_by_build_id TEXT,
  idempotency_key TEXT,
  manifest_sha256 TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT builds_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS builds_project_gitsha_idx ON builds (project_id, git_sha);
CREATE INDEX IF NOT EXISTS builds_project_created_idx ON builds (project_id, created_at);
CREATE INDEX IF NOT EXISTS builds_project_branch_created_idx ON builds (project_id, git_branch, created_at);
CREATE TABLE IF NOT EXISTS label_types (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  link_template TEXT,
  color TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT label_types_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS label_types_project_key_idx ON label_types (project_id, key);
CREATE TABLE IF NOT EXISTS build_labels (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  build_id TEXT NOT NULL,
  type_key TEXT NOT NULL,
  value TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT build_labels_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT build_labels_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS build_labels_build_type_value_idx ON build_labels (build_id, type_key, value);
CREATE TABLE IF NOT EXISTS build_references (
  project_id TEXT NOT NULL,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  build_id TEXT NOT NULL,
  CONSTRAINT build_references_pkey PRIMARY KEY (project_id, owner_type, owner_id, build_id),
  CONSTRAINT build_references_owner_type_check CHECK (owner_type IN ('baseline', 'investigation')),
  CONSTRAINT build_references_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT build_references_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS build_references_build_idx ON build_references (build_id);
CREATE TABLE IF NOT EXISTS build_reference_generations (
  project_id TEXT NOT NULL,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  generation BIGINT NOT NULL,
  CONSTRAINT build_reference_generations_pkey PRIMARY KEY (project_id, owner_type, owner_id),
  CONSTRAINT build_reference_generations_owner_type_check CHECK (owner_type IN ('baseline', 'investigation')),
  CONSTRAINT build_reference_generations_generation_check CHECK (generation >= 0),
  CONSTRAINT build_reference_generations_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS build_deletions (
  build_id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  content_released_at TIMESTAMP WITH TIME ZONE,
  storage_deleted_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT build_deletions_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE,
  CONSTRAINT build_deletions_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS build_content_releases (
  build_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  released_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT build_content_releases_pkey PRIMARY KEY (build_id, content_hash),
  CONSTRAINT build_content_releases_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS site_settings (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE TABLE IF NOT EXISTS shelf_defaults (
  id TEXT PRIMARY KEY,
  settings TEXT NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_by TEXT
);
CREATE TABLE IF NOT EXISTS schema_meta (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  migrated_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  hash TEXT NOT NULL CONSTRAINT tokens_hash_key UNIQUE,
  user_id TEXT,
  last_used_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT tokens_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS user_invite_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL CONSTRAINT user_invite_tokens_token_hash_key UNIQUE,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  used_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT user_invite_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS user_invite_tokens_user_id_idx ON user_invite_tokens (user_id);
CREATE TABLE IF NOT EXISTS user_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  service TEXT NOT NULL,
  token_encrypted TEXT NOT NULL,
  refresh_token_encrypted TEXT,
  expires_at TIMESTAMP WITH TIME ZONE,
  status TEXT DEFAULT 'ok' NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT user_connections_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS user_connections_user_service_idx ON user_connections (user_id, service);
CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  url TEXT NOT NULL,
  secret_encrypted TEXT NOT NULL,
  events TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT webhooks_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS notification_channels (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  provider TEXT NOT NULL,
  config TEXT NOT NULL,
  secret_encrypted TEXT,
  events TEXT,
  enabled BOOLEAN DEFAULT true NOT NULL,
  last_error TEXT,
  last_error_at TIMESTAMP WITH TIME ZONE,
  last_delivered_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT notification_channels_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS notification_channels_project_id_idx ON notification_channels (project_id);
CREATE TABLE IF NOT EXISTS notification_subscriptions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  events TEXT,
  via TEXT,
  enabled BOOLEAN DEFAULT true NOT NULL,
  review_requests BOOLEAN DEFAULT true NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT notification_subscriptions_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT notification_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS notification_subscriptions_project_user_idx ON notification_subscriptions (project_id, user_id);
CREATE TABLE IF NOT EXISTS capture_jobs (
  id TEXT PRIMARY KEY,
  entry TEXT NOT NULL,
  job_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  build_id TEXT,
  shard_id TEXT,
  attempt INTEGER DEFAULT 0 NOT NULL,
  max_attempts INTEGER DEFAULT 3 NOT NULL,
  status TEXT NOT NULL,
  visible_at TIMESTAMP WITH TIME ZONE,
  owner TEXT,
  payload TEXT,
  cancel_requested_at TIMESTAMP WITH TIME ZONE,
  active_key TEXT,
  rerun_requested_at TIMESTAMP WITH TIME ZONE,
  error TEXT,
  started_at TIMESTAMP WITH TIME ZONE,
  finished_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS capture_jobs_poll_idx ON capture_jobs (kind, visible_at, status);
CREATE INDEX IF NOT EXISTS capture_jobs_job_id_idx ON capture_jobs (job_id);
CREATE INDEX IF NOT EXISTS capture_jobs_build_id_idx ON capture_jobs (build_id);
CREATE INDEX IF NOT EXISTS capture_jobs_entry_created_idx ON capture_jobs (entry, created_at);
CREATE INDEX IF NOT EXISTS capture_jobs_entry_status_finished_idx ON capture_jobs (entry, status, finished_at);
CREATE TABLE IF NOT EXISTS capture_attempts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  build_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL,
  status TEXT DEFAULT 'queued' NOT NULL,
  error TEXT,
  req_id TEXT,
  story_count INTEGER DEFAULT 0 NOT NULL,
  failed_count INTEGER DEFAULT 0 NOT NULL,
  queued_at TIMESTAMP WITH TIME ZONE NOT NULL,
  started_at TIMESTAMP WITH TIME ZONE,
  finished_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT capture_attempts_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT capture_attempts_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS capture_attempts_build_no_idx ON capture_attempts (build_id, attempt_no);
CREATE INDEX IF NOT EXISTS capture_attempts_build_id_idx ON capture_attempts (build_id);
CREATE TABLE IF NOT EXISTS capture_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  build_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  level TEXT DEFAULT 'info' NOT NULL,
  message TEXT NOT NULL,
  fields TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT capture_logs_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT capture_logs_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE,
  CONSTRAINT capture_logs_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES capture_attempts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS capture_logs_attempt_seq_idx ON capture_logs (attempt_id, seq);
CREATE TABLE IF NOT EXISTS capture_shards (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  build_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  status TEXT DEFAULT 'pending' NOT NULL,
  attempt_id TEXT,
  payload TEXT,
  result TEXT,
  error TEXT,
  started_at TIMESTAMP WITH TIME ZONE,
  finished_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT capture_shards_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT capture_shards_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS capture_shards_build_kind_ordinal_idx ON capture_shards (build_id, kind, ordinal);
CREATE INDEX IF NOT EXISTS capture_shards_build_id_idx ON capture_shards (build_id);
CREATE TABLE IF NOT EXISTS build_reviews (
  id TEXT PRIMARY KEY,
  build_id TEXT NOT NULL,
  user_id TEXT,
  verdict TEXT NOT NULL,
  body TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT build_reviews_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE,
  CONSTRAINT build_reviews_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS build_reviews_build_id_idx ON build_reviews (build_id);
CREATE TABLE IF NOT EXISTS build_components (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  build_id TEXT NOT NULL,
  import_path TEXT NOT NULL,
  title TEXT NOT NULL,
  story_count INTEGER DEFAULT 0 NOT NULL,
  hash TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT build_components_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT build_components_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS build_components_build_id_idx ON build_components (build_id);
CREATE INDEX IF NOT EXISTS build_components_project_import_path_idx ON build_components (project_id, import_path);
CREATE TABLE IF NOT EXISTS build_package_usage (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  build_id TEXT NOT NULL,
  story_import_path TEXT NOT NULL,
  package_name TEXT NOT NULL,
  module_path TEXT NOT NULL,
  version TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT build_package_usage_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT build_package_usage_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS build_package_usage_build_id_idx ON build_package_usage (build_id);
CREATE TABLE IF NOT EXISTS content_uses (
  build_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  project_id TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  size_bytes BIGINT,
  released_at TIMESTAMP WITH TIME ZONE,
  collecting_at TIMESTAMP WITH TIME ZONE,
  claim_token TEXT,
  CONSTRAINT content_uses_pkey PRIMARY KEY (build_id, content_hash)
);
CREATE INDEX IF NOT EXISTS content_uses_hash_idx ON content_uses (content_hash);
CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  build_id TEXT NOT NULL,
  story_id TEXT NOT NULL,
  story_name TEXT NOT NULL,
  story_title TEXT NOT NULL,
  story_import_path TEXT,
  design_url TEXT,
  viewport_name TEXT DEFAULT 'desktop' NOT NULL,
  viewport_width INTEGER DEFAULT 1280 NOT NULL,
  viewport_height INTEGER DEFAULT 720 NOT NULL,
  screenshot_path TEXT NOT NULL,
  diff_path TEXT,
  diff_pixels INTEGER,
  diff_ratio DOUBLE PRECISION,
  diff_passed BOOLEAN,
  status TEXT DEFAULT 'pending' NOT NULL,
  reviewed_by TEXT,
  reviewed_at TIMESTAMP WITH TIME ZONE,
  infra_hash TEXT,
  env_change TEXT,
  inherited BOOLEAN DEFAULT false NOT NULL,
  baseline_id TEXT,
  baseline_version TEXT,
  source_build_id TEXT,
  comparison_image_path TEXT,
  comparison_metadata TEXT,
  mode TEXT,
  browser TEXT DEFAULT 'chromium' NOT NULL,
  duration_ms INTEGER,
  a11y_violations TEXT,
  unstable BOOLEAN,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT snapshots_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT snapshots_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS snapshots_build_id_idx ON snapshots (build_id);
CREATE INDEX IF NOT EXISTS snapshots_project_import_path_idx ON snapshots (project_id, story_import_path);
CREATE TABLE IF NOT EXISTS baselines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  story_id TEXT NOT NULL,
  viewport_name TEXT DEFAULT 'desktop' NOT NULL,
  branch TEXT NOT NULL,
  snapshot_id TEXT,
  source_build_id TEXT,
  screenshot_path TEXT NOT NULL,
  infra_hash TEXT,
  fingerprint TEXT,
  mode TEXT,
  browser TEXT DEFAULT 'chromium' NOT NULL,
  previous_screenshot_path TEXT,
  previous_fingerprint TEXT,
  previous_snapshot_id TEXT,
  previous_source_build_id TEXT,
  environment_migrated_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT baselines_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS baselines_project_story_idx ON baselines (project_id, story_id);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  build_id TEXT NOT NULL,
  snapshot_id TEXT,
  user_id TEXT,
  body TEXT NOT NULL,
  parent_id TEXT,
  resolved BOOLEAN DEFAULT false NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  story_id TEXT,
  mentions TEXT,
  kind TEXT DEFAULT 'comment' NOT NULL,
  resolved_at TIMESTAMP WITH TIME ZONE,
  resolved_by TEXT,
  CONSTRAINT comments_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT comments_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE,
  CONSTRAINT comments_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES snapshots(id) ON DELETE CASCADE,
  CONSTRAINT comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS comments_build_id_idx ON comments (build_id);
CREATE TABLE IF NOT EXISTS design_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  import_path TEXT,
  label TEXT,
  url TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT design_links_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS design_links_project_id_idx ON design_links (project_id);
CREATE TABLE IF NOT EXISTS design_credentials (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  token_encrypted TEXT NOT NULL,
  status TEXT DEFAULT 'unknown' NOT NULL,
  checked_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT design_credentials_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS design_credentials_project_provider_idx ON design_credentials (project_id, provider);
CREATE TABLE IF NOT EXISTS design_nodes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  viewer_id TEXT DEFAULT '' NOT NULL,
  file_key TEXT NOT NULL,
  node_id TEXT DEFAULT '' NOT NULL,
  name TEXT,
  version TEXT,
  last_modified TEXT,
  state TEXT DEFAULT 'ok' NOT NULL,
  render_path TEXT,
  render_version TEXT,
  notified_version TEXT,
  fetched_at TIMESTAMP WITH TIME ZONE NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT design_nodes_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS design_nodes_project_file_node_idx ON design_nodes (project_id, provider, viewer_id, file_key, node_id);
CREATE TABLE IF NOT EXISTS insights (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  build_id TEXT,
  kind TEXT NOT NULL,
  window_key TEXT,
  input_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  profile TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  verdict TEXT,
  summary TEXT,
  result TEXT,
  error_code TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  started_at TIMESTAMP WITH TIME ZONE,
  finished_at TIMESTAMP WITH TIME ZONE,
  CONSTRAINT insights_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  CONSTRAINT insights_build_id_fkey FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS insights_project_build_idx ON insights (project_id, build_id);
CREATE INDEX IF NOT EXISTS insights_created_at_idx ON insights (created_at);
CREATE UNIQUE INDEX IF NOT EXISTS insights_triage_unique_idx ON insights (project_id, build_id, kind, input_hash);
CREATE UNIQUE INDEX IF NOT EXISTS insights_health_unique_idx ON insights (project_id, kind, window_key);
CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY,
  insight_id TEXT,
  project_id TEXT NOT NULL,
  profile TEXT NOT NULL,
  task TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER DEFAULT 0 NOT NULL,
  output_tokens INTEGER DEFAULT 0 NOT NULL,
  estimated BOOLEAN DEFAULT false NOT NULL,
  images INTEGER DEFAULT 0 NOT NULL,
  status TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT ai_usage_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ai_usage_created_at_idx ON ai_usage (created_at);
CREATE INDEX IF NOT EXISTS ai_usage_project_created_idx ON ai_usage (project_id, created_at);
CREATE TABLE IF NOT EXISTS ai_budget_alerts (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  threshold INTEGER NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE TABLE IF NOT EXISTS git_connections (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  name TEXT NOT NULL,
  api_base TEXT,
  config TEXT NOT NULL,
  secret_encrypted TEXT,
  created_by TEXT,
  state TEXT DEFAULT 'active' NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE TABLE IF NOT EXISTS git_repository_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  host TEXT NOT NULL,
  owner TEXT NOT NULL,
  repo TEXT NOT NULL,
  host_repository_id TEXT,
  prefix TEXT DEFAULT '' NOT NULL,
  state TEXT DEFAULT 'pending' NOT NULL,
  reason TEXT,
  outputs TEXT DEFAULT '{}' NOT NULL,
  installation_id TEXT,
  requested_by TEXT,
  approved_by TEXT,
  approved_at TIMESTAMP WITH TIME ZONE,
  last_delivered_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT git_repository_links_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS git_repository_links_repository_idx ON git_repository_links (host, owner, repo, prefix);
CREATE INDEX IF NOT EXISTS git_repository_links_project_id_idx ON git_repository_links (project_id);
CREATE INDEX IF NOT EXISTS git_repository_links_connection_id_idx ON git_repository_links (connection_id);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL CONSTRAINT push_subscriptions_endpoint_key UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  last_success_at TIMESTAMP WITH TIME ZONE,
  failure_count INTEGER DEFAULT 0 NOT NULL,
  CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS delivery_log (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  event TEXT NOT NULL,
  outcome TEXT NOT NULL,
  http_status INTEGER,
  error TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  CONSTRAINT delivery_log_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS delivery_log_target_idx ON delivery_log (project_id, target_kind, target_id, created_at);
CREATE INDEX IF NOT EXISTS delivery_log_created_idx ON delivery_log (created_at);
`;
