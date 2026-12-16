CREATE TABLE IF NOT EXISTS region_season_month_counts (
  area_label TEXT NOT NULL,
  month INTEGER NOT NULL,
  record_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (area_label, month)
);
