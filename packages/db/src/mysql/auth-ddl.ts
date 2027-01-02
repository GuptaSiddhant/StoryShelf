/**
 * MySQL DDL of the auth engine's tables. Hand-written (ADR 0041 decision 3): the auth bridge has its
 * own model registry, so these stay out of `generated-ddl.ts` until that registry is neutral too.
 * `table-factory.test.ts` still compares them with core's neutral auth tables.
 */
export const AUTH_DDL = `
CREATE TABLE IF NOT EXISTS \`user\` (
  id VARCHAR(64) PRIMARY KEY,
  name TEXT NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  email_verified TINYINT(1) NOT NULL DEFAULT false,
  image TEXT,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL
);
CREATE TABLE IF NOT EXISTS session (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  token VARCHAR(512) NOT NULL UNIQUE,
  expires_at DATETIME(3) NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  CONSTRAINT fk_session_user_id FOREIGN KEY (user_id) REFERENCES \`user\`(id) ON DELETE CASCADE
);
CREATE INDEX session_token_idx ON session (token);
CREATE INDEX session_user_id_idx ON session (user_id);
CREATE TABLE IF NOT EXISTS account (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at DATETIME(3),
  refresh_token_expires_at DATETIME(3),
  scope TEXT,
  expires_at DATETIME(3),
  password TEXT,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  CONSTRAINT fk_account_user_id FOREIGN KEY (user_id) REFERENCES \`user\`(id) ON DELETE CASCADE
);
CREATE INDEX account_user_id_idx ON account (user_id);
CREATE TABLE IF NOT EXISTS verification (
  id VARCHAR(64) PRIMARY KEY,
  identifier VARCHAR(255) NOT NULL,
  value TEXT NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL
);
CREATE INDEX verification_identifier_idx ON verification (identifier);
CREATE TABLE IF NOT EXISTS passkey (
  id VARCHAR(64) PRIMARY KEY,
  name TEXT,
  public_key TEXT NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  credential_id VARCHAR(255) NOT NULL,
  counter INTEGER NOT NULL,
  device_type TEXT NOT NULL,
  backed_up TINYINT(1) NOT NULL DEFAULT false,
  transports TEXT,
  aaguid TEXT,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3),
  CONSTRAINT fk_passkey_user_id FOREIGN KEY (user_id) REFERENCES \`user\`(id) ON DELETE CASCADE
);
CREATE INDEX passkey_user_id_idx ON passkey (user_id);
CREATE INDEX passkey_credential_id_idx ON passkey (credential_id);
CREATE TABLE IF NOT EXISTS \`ssoProvider\` (
  id VARCHAR(64) PRIMARY KEY,
  issuer TEXT NOT NULL,
  oidc_config TEXT,
  saml_config TEXT,
  user_id VARCHAR(64) NOT NULL,
  provider_id VARCHAR(64) NOT NULL UNIQUE,
  organization_id TEXT,
  domain VARCHAR(255) NOT NULL,
  CONSTRAINT fk_ssoProvider_user_id FOREIGN KEY (user_id) REFERENCES \`user\`(id) ON DELETE CASCADE
);
CREATE INDEX ssoprovider_domain_idx ON \`ssoProvider\` (domain);
`;
