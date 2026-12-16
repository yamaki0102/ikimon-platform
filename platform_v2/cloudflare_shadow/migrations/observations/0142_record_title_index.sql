CREATE TABLE IF NOT EXISTS record_title_index (
  observation_id TEXT PRIMARY KEY,
  custom_title TEXT NULL,
  signboard_title TEXT NULL,
  updated_at TEXT NOT NULL
);
