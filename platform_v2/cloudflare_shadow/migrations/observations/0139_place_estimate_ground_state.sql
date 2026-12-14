CREATE TABLE IF NOT EXISTS place_estimate_ground_state (
  place_id TEXT PRIMARY KEY,
  ground_updated_at TEXT NOT NULL
);

INSERT OR REPLACE INTO place_estimate_ground_state (place_id, ground_updated_at)
SELECT c.place_id, MAX(c.ground_updated_at)
  FROM place_estimate_cells c
 WHERE c.ground_updated_at IS NOT NULL
 GROUP BY c.place_id;
