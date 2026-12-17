CREATE TABLE IF NOT EXISTS place_v4_snapshots (
  place_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  watermark TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
