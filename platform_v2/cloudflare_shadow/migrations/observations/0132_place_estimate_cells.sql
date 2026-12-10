CREATE TABLE IF NOT EXISTS place_estimate_cells (
  cell_id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL,
  cell_row INTEGER NOT NULL,
  cell_col INTEGER NOT NULL,
  center_lat REAL NOT NULL,
  center_lng REAL NOT NULL,
  sat_veg_fraction REAL,
  sat_canopy_fraction REAL,
  sat_ndvi_mean REAL,
  sat_winter_ndvi_mean REAL,
  sat_updated_at TEXT,
  sat_source TEXT,
  ground_record_count INTEGER NOT NULL DEFAULT 0,
  ground_photo_count INTEGER NOT NULL DEFAULT 0,
  ground_last_record_at TEXT,
  ground_updated_at TEXT,
  est_veg_fraction REAL,
  est_confidence REAL,
  est_updated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_place_estimate_cells_place ON place_estimate_cells (place_id);
CREATE TABLE IF NOT EXISTS place_estimate_cell_records (
  cell_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  counted_at TEXT NOT NULL,
  PRIMARY KEY (cell_id, record_id)
);
CREATE INDEX IF NOT EXISTS idx_place_estimate_cell_records_record ON place_estimate_cell_records (record_id);
