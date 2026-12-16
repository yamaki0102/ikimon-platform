CREATE TABLE IF NOT EXISTS observation_photo_declarations (
  observation_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  sha256s_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
