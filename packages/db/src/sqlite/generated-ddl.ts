/**
 * Generated from core's neutral tables (`packages/core/src/db/tables/`). Do not edit: change the
 * table, then run `nub packages/db/scripts/generate-ddl.ts`.
 */
export const GENERATED_DDL = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  git_repository TEXT,
  git_default_branch TEXT DEFAULT 'main' NOT NULL,
  pixel_threshold REAL DEFAULT 0.1 NOT NULL,
  max_diff_ratio REAL DEFAULT 0.01 NOT NULL,
  public_branch_regex TEXT,
  storybook_meta TEXT,
  execute_play INTEGER DEFAULT 0 NOT NULL,
  play_timeout_ms INTEGER DEFAULT 10000 NOT NULL,
  run_a11y INTEGER DEFAULT 1 NOT NULL,
  run_tests INTEGER DEFAULT 0 NOT NULL,
  switch_stories INTEGER DEFAULT 0 NOT NULL,
  strict_environment INTEGER DEFAULT 0 NOT NULL,
  detect_unstable INTEGER DEFAULT 1 NOT NULL,
  browser TEXT DEFAULT 'chromium' NOT NULL,
  viewports TEXT,
  browsers TEXT,
  modes_allowlist TEXT,
  automigrate INTEGER DEFAULT 0 NOT NULL,
  ai_profile TEXT,
  review_enabled INTEGER DEFAULT 1 NOT NULL,
  review_approvals INTEGER DEFAULT 1 NOT NULL,
  require_verified_default INTEGER DEFAULT 1 NOT NULL,
  storybook_url_ttl_seconds INTEGER,
  component_owners TEXT,
  cancel_superseded INTEGER DEFAULT 1 NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  role TEXT DEFAULT 'member' NOT NULL,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  password_hash TEXT,
  display_name_override TEXT,
  auth_provider TEXT DEFAULT 'oidc' NOT NULL,
  disabled INTEGER DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS project_members (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT DEFAULT 'viewer' NOT NULL,
  source TEXT DEFAULT 'manual' NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS project_members_project_user_idx ON project_members (project_id, user_id);
CREATE TABLE IF NOT EXISTS project_group_mappings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL,
  role TEXT DEFAULT 'viewer' NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS project_group_mappings_project_group_idx ON project_group_mappings (project_id, group_name);
CREATE TABLE IF NOT EXISTS project_links (
  id TEXT PRIMARY KEY,
  downstream_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  upstream_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  package_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS project_links_downstream_package_idx ON project_links (downstream_id, package_name);
CREATE TABLE IF NOT EXISTS builds (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  git_sha TEXT NOT NULL,
  git_branch TEXT NOT NULL,
  is_default INTEGER DEFAULT 0 NOT NULL,
  branch_verified TEXT,
  author_email TEXT,
  author_name TEXT,
  message TEXT,
  public INTEGER DEFAULT 0 NOT NULL,
  status TEXT DEFAULT 'pending' NOT NULL,
  retention_state TEXT DEFAULT 'available' NOT NULL,
  snapshot_count INTEGER DEFAULT 0 NOT NULL,
  changed_count INTEGER DEFAULT 0 NOT NULL,
  approved_count INTEGER DEFAULT 0 NOT NULL,
  rejected_count INTEGER DEFAULT 0 NOT NULL,
  inherited_count INTEGER DEFAULT 0 NOT NULL,
  affected_only INTEGER DEFAULT 1 NOT NULL,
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS builds_project_gitsha_idx ON builds (project_id, git_sha);
CREATE INDEX IF NOT EXISTS builds_project_created_idx ON builds (project_id, created_at);
CREATE INDEX IF NOT EXISTS builds_project_branch_created_idx ON builds (project_id, git_branch, created_at);
CREATE TABLE IF NOT EXISTS label_types (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  link_template TEXT,
  color TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS label_types_project_key_idx ON label_types (project_id, key);
CREATE TABLE IF NOT EXISTS build_labels (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  type_key TEXT NOT NULL,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS build_labels_build_type_value_idx ON build_labels (build_id, type_key, value);
CREATE TABLE IF NOT EXISTS build_references (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE RESTRICT,
  PRIMARY KEY (project_id, owner_type, owner_id, build_id),
  CONSTRAINT build_references_owner_type_check CHECK (owner_type IN ('baseline', 'investigation'))
);
CREATE INDEX IF NOT EXISTS build_references_build_idx ON build_references (build_id);
CREATE TABLE IF NOT EXISTS build_reference_generations (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  PRIMARY KEY (project_id, owner_type, owner_id),
  CONSTRAINT build_reference_generations_owner_type_check CHECK (owner_type IN ('baseline', 'investigation')),
  CONSTRAINT build_reference_generations_generation_check CHECK (generation >= 0)
);
CREATE TABLE IF NOT EXISTS build_deletions (
  build_id TEXT PRIMARY KEY REFERENCES builds(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  content_released_at TEXT,
  storage_deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS build_content_releases (
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  released_at TEXT NOT NULL,
  PRIMARY KEY (build_id, content_hash)
);
CREATE TABLE IF NOT EXISTS site_settings (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shelf_defaults (
  id TEXT PRIMARY KEY,
  settings TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);
CREATE TABLE IF NOT EXISTS schema_meta (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  migrated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  last_used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_invite_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS user_invite_tokens_user_id_idx ON user_invite_tokens (user_id);
CREATE TABLE IF NOT EXISTS user_connections (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service TEXT NOT NULL,
  token_encrypted TEXT NOT NULL,
  refresh_token_encrypted TEXT,
  expires_at TEXT,
  status TEXT DEFAULT 'ok' NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS user_connections_user_service_idx ON user_connections (user_id, service);
CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  secret_encrypted TEXT NOT NULL,
  events TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notification_channels (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  config TEXT NOT NULL,
  secret_encrypted TEXT,
  events TEXT,
  enabled INTEGER DEFAULT 1 NOT NULL,
  last_error TEXT,
  last_error_at TEXT,
  last_delivered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notification_channels_project_id_idx ON notification_channels (project_id);
CREATE TABLE IF NOT EXISTS notification_subscriptions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  events TEXT,
  via TEXT,
  enabled INTEGER DEFAULT 1 NOT NULL,
  review_requests INTEGER DEFAULT 1 NOT NULL,
  created_at TEXT NOT NULL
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
  visible_at TEXT,
  owner TEXT,
  payload TEXT,
  cancel_requested_at TEXT,
  active_key TEXT,
  rerun_requested_at TEXT,
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS capture_jobs_poll_idx ON capture_jobs (kind, visible_at, status);
CREATE INDEX IF NOT EXISTS capture_jobs_job_id_idx ON capture_jobs (job_id);
CREATE INDEX IF NOT EXISTS capture_jobs_build_id_idx ON capture_jobs (build_id);
CREATE INDEX IF NOT EXISTS capture_jobs_entry_created_idx ON capture_jobs (entry, created_at);
CREATE INDEX IF NOT EXISTS capture_jobs_entry_status_finished_idx ON capture_jobs (entry, status, finished_at);
CREATE TABLE IF NOT EXISTS capture_attempts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  attempt_no INTEGER NOT NULL,
  status TEXT DEFAULT 'queued' NOT NULL,
  error TEXT,
  req_id TEXT,
  story_count INTEGER DEFAULT 0 NOT NULL,
  failed_count INTEGER DEFAULT 0 NOT NULL,
  queued_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS capture_attempts_build_no_idx ON capture_attempts (build_id, attempt_no);
CREATE INDEX IF NOT EXISTS capture_attempts_build_id_idx ON capture_attempts (build_id);
CREATE TABLE IF NOT EXISTS capture_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  attempt_id TEXT NOT NULL REFERENCES capture_attempts(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  level TEXT DEFAULT 'info' NOT NULL,
  message TEXT NOT NULL,
  fields TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS capture_logs_attempt_seq_idx ON capture_logs (attempt_id, seq);
CREATE TABLE IF NOT EXISTS capture_shards (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  status TEXT DEFAULT 'pending' NOT NULL,
  attempt_id TEXT,
  payload TEXT,
  result TEXT,
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS capture_shards_build_kind_ordinal_idx ON capture_shards (build_id, kind, ordinal);
CREATE INDEX IF NOT EXISTS capture_shards_build_id_idx ON capture_shards (build_id);
CREATE TABLE IF NOT EXISTS build_reviews (
  id TEXT PRIMARY KEY,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  verdict TEXT NOT NULL,
  body TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS build_reviews_build_id_idx ON build_reviews (build_id);
CREATE TABLE IF NOT EXISTS build_components (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  import_path TEXT NOT NULL,
  title TEXT NOT NULL,
  story_count INTEGER DEFAULT 0 NOT NULL,
  hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS build_components_build_id_idx ON build_components (build_id);
CREATE INDEX IF NOT EXISTS build_components_project_import_path_idx ON build_components (project_id, import_path);
CREATE TABLE IF NOT EXISTS build_package_usage (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  story_import_path TEXT NOT NULL,
  package_name TEXT NOT NULL,
  module_path TEXT NOT NULL,
  version TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS build_package_usage_build_id_idx ON build_package_usage (build_id);
CREATE TABLE IF NOT EXISTS content_uses (
  build_id TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  project_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  size_bytes INTEGER,
  released_at TEXT,
  collecting_at TEXT,
  claim_token TEXT,
  PRIMARY KEY (build_id, content_hash)
);
CREATE INDEX IF NOT EXISTS content_uses_hash_idx ON content_uses (content_hash);
CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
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
  diff_ratio REAL,
  diff_passed INTEGER,
  status TEXT DEFAULT 'pending' NOT NULL,
  reviewed_by TEXT,
  reviewed_at TEXT,
  infra_hash TEXT,
  env_change TEXT,
  inherited INTEGER DEFAULT 0 NOT NULL,
  baseline_id TEXT,
  baseline_version TEXT,
  source_build_id TEXT,
  comparison_image_path TEXT,
  comparison_metadata TEXT,
  mode TEXT,
  browser TEXT DEFAULT 'chromium' NOT NULL,
  duration_ms INTEGER,
  a11y_violations TEXT,
  unstable INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS snapshots_build_id_idx ON snapshots (build_id);
CREATE TABLE IF NOT EXISTS baselines (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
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
  environment_migrated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS baselines_project_story_idx ON baselines (project_id, story_id);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
  snapshot_id TEXT REFERENCES snapshots(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  parent_id TEXT,
  resolved INTEGER DEFAULT 0 NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  story_id TEXT,
  mentions TEXT,
  kind TEXT DEFAULT 'comment' NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT
);
CREATE INDEX IF NOT EXISTS comments_build_id_idx ON comments (build_id);
CREATE TABLE IF NOT EXISTS design_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  import_path TEXT,
  label TEXT,
  url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS design_links_project_id_idx ON design_links (project_id);
CREATE TABLE IF NOT EXISTS design_credentials (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  token_encrypted TEXT NOT NULL,
  status TEXT DEFAULT 'unknown' NOT NULL,
  checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS design_credentials_project_provider_idx ON design_credentials (project_id, provider);
CREATE TABLE IF NOT EXISTS design_nodes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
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
  fetched_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS design_nodes_project_file_node_idx ON design_nodes (project_id, provider, viewer_id, file_key, node_id);
CREATE TABLE IF NOT EXISTS insights (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  build_id TEXT REFERENCES builds(id) ON DELETE CASCADE,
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
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS insights_project_build_idx ON insights (project_id, build_id);
CREATE INDEX IF NOT EXISTS insights_created_at_idx ON insights (created_at);
CREATE UNIQUE INDEX IF NOT EXISTS insights_triage_unique_idx ON insights (project_id, build_id, kind, input_hash);
CREATE UNIQUE INDEX IF NOT EXISTS insights_health_unique_idx ON insights (project_id, kind, window_key);
CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY,
  insight_id TEXT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  profile TEXT NOT NULL,
  task TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER DEFAULT 0 NOT NULL,
  output_tokens INTEGER DEFAULT 0 NOT NULL,
  estimated INTEGER DEFAULT 0 NOT NULL,
  images INTEGER DEFAULT 0 NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_usage_created_at_idx ON ai_usage (created_at);
CREATE INDEX IF NOT EXISTS ai_usage_project_created_idx ON ai_usage (project_id, created_at);
CREATE TABLE IF NOT EXISTS ai_budget_alerts (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  threshold INTEGER NOT NULL,
  created_at TEXT NOT NULL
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
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS git_repository_links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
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
  approved_at TEXT,
  last_delivered_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS git_repository_links_repository_idx ON git_repository_links (host, owner, repo, prefix);
CREATE INDEX IF NOT EXISTS git_repository_links_project_id_idx ON git_repository_links (project_id);
CREATE INDEX IF NOT EXISTS git_repository_links_connection_id_idx ON git_repository_links (connection_id);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  last_success_at TEXT,
  failure_count INTEGER DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS delivery_log (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  event TEXT NOT NULL,
  outcome TEXT NOT NULL,
  http_status INTEGER,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS delivery_log_target_idx ON delivery_log (project_id, target_kind, target_id, created_at);
CREATE INDEX IF NOT EXISTS delivery_log_created_idx ON delivery_log (created_at);
`;
