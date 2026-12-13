CREATE TABLE IF NOT EXISTS area_label_backfill_state (
  observation_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  reason TEXT,
  updated_at TEXT NOT NULL
);
