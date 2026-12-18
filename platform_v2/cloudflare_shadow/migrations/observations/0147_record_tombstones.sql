CREATE TABLE record_tombstones (
  record_id TEXT PRIMARY KEY,
  source_key TEXT,
  deleted_at TEXT NOT NULL,
  actor_kind TEXT NOT NULL,
  reason_category TEXT NOT NULL
);

CREATE INDEX idx_record_tombstones_source_key ON record_tombstones (source_key);

CREATE TABLE record_delete_previews (
  record_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  nonce_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (record_id, actor_user_id)
);

CREATE TABLE IF NOT EXISTS record_delete_pending_assets (
  record_id TEXT NOT NULL,
  object_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (record_id, object_key)
);
