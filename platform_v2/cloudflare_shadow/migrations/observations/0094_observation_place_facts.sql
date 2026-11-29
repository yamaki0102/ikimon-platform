CREATE TABLE IF NOT EXISTS observation_place_facts (
  observation_id TEXT PRIMARY KEY,
  elevation_m REAL,
  slope_deg REAL,
  relief_m REAL,
  relief_kind TEXT,
  water_distance_m REAL,
  water_kind TEXT,
  rule_version TEXT NOT NULL,
  source_json TEXT NOT NULL,
  computed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
