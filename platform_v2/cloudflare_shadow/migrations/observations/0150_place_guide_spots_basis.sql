-- Add 'observation_record' to place_guide_spots.basis CHECK by rebuilding both
-- guide tables. Rename order keeps the photos -> spots foreign key consistent:
-- renaming a table rewrites FK references in dependent tables, so the backup
-- pair stays linked, and the final pair is created fresh with the same names.
ALTER TABLE place_guide_spot_photos RENAME TO place_guide_spot_photos_bak0150;
ALTER TABLE place_guide_spots RENAME TO place_guide_spots_bak0150;
DROP INDEX idx_place_guide_spots_place;
DROP INDEX idx_place_guide_spot_photos_spot;

CREATE TABLE place_guide_spots (
  spot_id TEXT PRIMARY KEY,
  place_id TEXT NOT NULL,
  spot_no INTEGER NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  lat REAL,
  lng REAL,
  visibility TEXT NOT NULL CHECK (visibility IN ('A', 'B', 'C')),
  basis TEXT NOT NULL CHECK (basis IN ('owner_statement', 'verified', 'checking', 'observation_record')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (place_id, spot_no)
);

INSERT INTO place_guide_spots (spot_id, place_id, spot_no, name, body, lat, lng, visibility, basis, sort_order, created_at, updated_at)
SELECT spot_id, place_id, spot_no, name, body, lat, lng, visibility, basis, sort_order, created_at, updated_at FROM place_guide_spots_bak0150;

CREATE INDEX idx_place_guide_spots_place ON place_guide_spots (place_id, visibility, sort_order);

CREATE TABLE place_guide_spot_photos (
  photo_id TEXT PRIMARY KEY,
  spot_id TEXT NOT NULL REFERENCES place_guide_spots(spot_id),
  r2_key TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO place_guide_spot_photos (photo_id, spot_id, r2_key, sort_order, created_at)
SELECT photo_id, spot_id, r2_key, sort_order, created_at FROM place_guide_spot_photos_bak0150;

CREATE INDEX idx_place_guide_spot_photos_spot ON place_guide_spot_photos (spot_id, sort_order);

DROP TABLE place_guide_spot_photos_bak0150;
DROP TABLE place_guide_spots_bak0150;
