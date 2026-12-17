CREATE TABLE IF NOT EXISTS place_sensitive_flags (
  place_id TEXT PRIMARY KEY,
  has_sensitive_taxon INTEGER NOT NULL DEFAULT 0,
  sensitive_observation_count INTEGER NOT NULL DEFAULT 0,
  latest_confirmed_at TEXT,
  list_version TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS observation_place_sensitive_pairs (
  observation_id TEXT NOT NULL,
  place_id TEXT NOT NULL,
  tier TEXT NOT NULL,
  list_version TEXT,
  confirmed_at TEXT NOT NULL,
  PRIMARY KEY (observation_id, place_id)
);
CREATE INDEX IF NOT EXISTS idx_observation_place_sensitive_pairs_place ON observation_place_sensitive_pairs (place_id);
