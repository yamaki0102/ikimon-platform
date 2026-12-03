CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  request_source_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_pending_user
  ON password_reset_tokens(user_id) WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS password_reset_request_usage (
  window_start INTEGER NOT NULL,
  scope TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (window_start, scope)
);
