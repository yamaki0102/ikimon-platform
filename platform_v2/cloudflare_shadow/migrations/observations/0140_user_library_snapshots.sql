CREATE TABLE IF NOT EXISTS user_library_snapshots (
  user_id TEXT NOT NULL,
  view_key TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  watermark TEXT NOT NULL,
  built_at TEXT NOT NULL,
  PRIMARY KEY (user_id, view_key)
);
