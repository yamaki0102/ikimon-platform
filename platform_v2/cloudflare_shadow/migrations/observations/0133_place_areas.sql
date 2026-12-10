CREATE TABLE IF NOT EXISTS place_areas (
  area_id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',
  seq INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_place_areas_place ON place_areas (place_id, status, seq);

CREATE TABLE IF NOT EXISTS place_area_boundaries (
  boundary_id TEXT PRIMARY KEY,
  area_id TEXT NOT NULL,
  geometry_json TEXT NOT NULL,
  accuracy TEXT NOT NULL DEFAULT 'approximate',
  version INTEGER NOT NULL DEFAULT 1,
  superseded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_place_area_boundaries_area ON place_area_boundaries (area_id, superseded);

CREATE TABLE IF NOT EXISTS monitoring_points (
  point_id TEXT PRIMARY KEY,
  area_id TEXT NOT NULL,
  legacy_plot_id TEXT,
  seq INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL,
  lat REAL,
  lng REAL,
  heading_deg REAL,
  shot_types_json TEXT NOT NULL DEFAULT '["overview"]',
  reference_observation_ids_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_monitoring_points_area ON monitoring_points (area_id, status, seq);

CREATE TABLE IF NOT EXISTS place_monitoring_settings (
  place_id TEXT PRIMARY KEY,
  allow_baseline_from_first_shot INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS place_area_record_memberships (
  record_id TEXT NOT NULL,
  area_id TEXT NOT NULL,
  basis TEXT NOT NULL,
  derived_at TEXT NOT NULL,
  PRIMARY KEY (record_id, area_id)
);
CREATE INDEX IF NOT EXISTS idx_place_area_record_memberships_area ON place_area_record_memberships (area_id);

CREATE TABLE IF NOT EXISTS monitoring_legacy_site_map (
  legacy_site_id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
