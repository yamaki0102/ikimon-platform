ALTER TABLE ext_events ADD COLUMN fee_basic TEXT;
ALTER TABLE ext_events ADD COLUMN fee_free INTEGER;
ALTER TABLE ext_events ADD COLUMN kids INTEGER;
ALTER TABLE ext_events ADD COLUMN indoor INTEGER;
ALTER TABLE ext_events ADD COLUMN apply_required INTEGER;
ALTER TABLE ext_events ADD COLUMN capacity_text TEXT;
ALTER TABLE ext_events ADD COLUMN topic TEXT NOT NULL DEFAULT 'other';
ALTER TABLE ext_events ADD COLUMN topic_ready INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ext_events ADD COLUMN category_key TEXT NOT NULL DEFAULT '';
ALTER TABLE ext_events ADD COLUMN sourced INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ext_events ADD COLUMN ward_code TEXT NOT NULL DEFAULT '';
ALTER TABLE ext_events ADD COLUMN ward_name TEXT;
ALTER TABLE ext_events ADD COLUMN place_name TEXT;
ALTER TABLE ext_events ADD COLUMN zukan_place_id TEXT;
ALTER TABLE ext_events ADD COLUMN organizer_name TEXT;
ALTER TABLE ext_events ADD COLUMN start_day TEXT NOT NULL DEFAULT '';
ALTER TABLE ext_events ADD COLUMN end_day TEXT NOT NULL DEFAULT '';
ALTER TABLE ext_events ADD COLUMN fee_state TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE ext_events ADD COLUMN kids_flag INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ext_events ADD COLUMN rain_flag INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ext_events ADD COLUMN noreserve_flag INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ext_events ADD COLUMN rep_record_id TEXT;
ALTER TABLE ext_events ADD COLUMN rep_url TEXT;
ALTER TABLE ext_events ADD COLUMN rep_source_name TEXT;
ALTER TABLE ext_events ADD COLUMN rep_fetched_at TEXT;
ALTER TABLE ext_events ADD COLUMN rep_first_seen_at TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS ext_events_topic_ready ON ext_events(topic_ready, city_unit_id, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_time ON ext_events(city_unit_id, status, sourced, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_topic ON ext_events(city_unit_id, status, sourced, topic, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_fee_state ON ext_events(city_unit_id, status, sourced, fee_state, starts_at, event_id, fee_free);
CREATE INDEX IF NOT EXISTS ext_events_page_fee_free ON ext_events(city_unit_id, status, sourced, fee_free, starts_at, event_id, fee_state);
CREATE INDEX IF NOT EXISTS ext_events_page_kids ON ext_events(city_unit_id, status, sourced, kids_flag, starts_at, event_id, kids);
CREATE INDEX IF NOT EXISTS ext_events_page_kids_raw ON ext_events(city_unit_id, status, sourced, kids, starts_at, event_id, kids_flag);
CREATE INDEX IF NOT EXISTS ext_events_page_rain ON ext_events(city_unit_id, status, sourced, rain_flag, starts_at, event_id, indoor);
CREATE INDEX IF NOT EXISTS ext_events_page_noreserve ON ext_events(city_unit_id, status, sourced, noreserve_flag, starts_at, event_id, apply_required);
CREATE INDEX IF NOT EXISTS ext_events_page_ward ON ext_events(city_unit_id, status, sourced, ward_code, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_category ON ext_events(city_unit_id, status, sourced, category_key, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_day ON ext_events(city_unit_id, status, sourced, start_day, end_day, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_day_topic ON ext_events(city_unit_id, status, sourced, topic, start_day, end_day, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_day_fee_state ON ext_events(city_unit_id, status, sourced, fee_state, start_day, end_day, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_day_kids ON ext_events(city_unit_id, status, sourced, kids_flag, start_day, end_day, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_day_rain ON ext_events(city_unit_id, status, sourced, rain_flag, start_day, end_day, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_day_noreserve ON ext_events(city_unit_id, status, sourced, noreserve_flag, start_day, end_day, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_day_ward ON ext_events(city_unit_id, status, sourced, ward_code, start_day, end_day, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_day_category ON ext_events(city_unit_id, status, sourced, category_key, start_day, end_day, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_new_count ON ext_events(city_unit_id, status, sourced, ward_code, category_key, topic, fee_state, kids_flag, rain_flag, noreserve_flag, rep_first_seen_at, event_id);

CREATE TABLE IF NOT EXISTS ext_event_city_ready (
  city_unit_id TEXT PRIMARY KEY,
  ready_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ext_event_counts (
  city_unit_id TEXT NOT NULL,
  status TEXT NOT NULL,
  sourced INTEGER NOT NULL,
  ward_code TEXT NOT NULL,
  ward_name TEXT NOT NULL DEFAULT '',
  category_key TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, status, sourced, ward_code, category_key, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);
CREATE INDEX IF NOT EXISTS ext_event_counts_city ON ext_event_counts(city_unit_id, status, sourced, ward_code, category_key, topic);
