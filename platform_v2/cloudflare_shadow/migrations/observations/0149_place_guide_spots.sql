CREATE TABLE place_guide_spots (
  spot_id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL,
  spot_no INTEGER NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  lat REAL,
  lng REAL,
  visibility TEXT NOT NULL CHECK (visibility IN ('A', 'B', 'C')),
  basis TEXT NOT NULL CHECK (basis IN ('owner_statement', 'verified', 'checking')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (place_id, spot_no)
);

CREATE INDEX idx_place_guide_spots_place ON place_guide_spots (place_id, visibility, sort_order);

CREATE TABLE place_guide_spot_photos (
  photo_id TEXT PRIMARY KEY,
  spot_id TEXT NOT NULL REFERENCES place_guide_spots(spot_id),
  r2_key TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_place_guide_spot_photos_spot ON place_guide_spot_photos (spot_id, sort_order);
