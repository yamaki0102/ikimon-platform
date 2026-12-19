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
CREATE INDEX IF NOT EXISTS ext_events_list_b_f0 ON ext_events(city_unit_id, status, sourced, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f1 ON ext_events(city_unit_id, status, sourced, fee_state, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f2 ON ext_events(city_unit_id, status, sourced, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f3 ON ext_events(city_unit_id, status, sourced, fee_state, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f4 ON ext_events(city_unit_id, status, sourced, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f5 ON ext_events(city_unit_id, status, sourced, fee_state, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f6 ON ext_events(city_unit_id, status, sourced, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f7 ON ext_events(city_unit_id, status, sourced, fee_state, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f8 ON ext_events(city_unit_id, status, sourced, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f9 ON ext_events(city_unit_id, status, sourced, fee_state, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f10 ON ext_events(city_unit_id, status, sourced, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f11 ON ext_events(city_unit_id, status, sourced, fee_state, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f12 ON ext_events(city_unit_id, status, sourced, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f13 ON ext_events(city_unit_id, status, sourced, fee_state, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f14 ON ext_events(city_unit_id, status, sourced, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_b_f15 ON ext_events(city_unit_id, status, sourced, fee_state, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f0 ON ext_events(city_unit_id, status, sourced, ward_code, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f1 ON ext_events(city_unit_id, status, sourced, ward_code, fee_state, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f2 ON ext_events(city_unit_id, status, sourced, ward_code, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f3 ON ext_events(city_unit_id, status, sourced, ward_code, fee_state, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f4 ON ext_events(city_unit_id, status, sourced, ward_code, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f5 ON ext_events(city_unit_id, status, sourced, ward_code, fee_state, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f6 ON ext_events(city_unit_id, status, sourced, ward_code, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f7 ON ext_events(city_unit_id, status, sourced, ward_code, fee_state, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f8 ON ext_events(city_unit_id, status, sourced, ward_code, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f9 ON ext_events(city_unit_id, status, sourced, ward_code, fee_state, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f10 ON ext_events(city_unit_id, status, sourced, ward_code, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f11 ON ext_events(city_unit_id, status, sourced, ward_code, fee_state, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f12 ON ext_events(city_unit_id, status, sourced, ward_code, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f13 ON ext_events(city_unit_id, status, sourced, ward_code, fee_state, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f14 ON ext_events(city_unit_id, status, sourced, ward_code, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_w_f15 ON ext_events(city_unit_id, status, sourced, ward_code, fee_state, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f0 ON ext_events(city_unit_id, status, sourced, topic, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f1 ON ext_events(city_unit_id, status, sourced, topic, fee_state, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f2 ON ext_events(city_unit_id, status, sourced, topic, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f3 ON ext_events(city_unit_id, status, sourced, topic, fee_state, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f4 ON ext_events(city_unit_id, status, sourced, topic, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f5 ON ext_events(city_unit_id, status, sourced, topic, fee_state, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f6 ON ext_events(city_unit_id, status, sourced, topic, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f7 ON ext_events(city_unit_id, status, sourced, topic, fee_state, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f8 ON ext_events(city_unit_id, status, sourced, topic, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f9 ON ext_events(city_unit_id, status, sourced, topic, fee_state, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f10 ON ext_events(city_unit_id, status, sourced, topic, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f11 ON ext_events(city_unit_id, status, sourced, topic, fee_state, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f12 ON ext_events(city_unit_id, status, sourced, topic, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f13 ON ext_events(city_unit_id, status, sourced, topic, fee_state, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f14 ON ext_events(city_unit_id, status, sourced, topic, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_t_f15 ON ext_events(city_unit_id, status, sourced, topic, fee_state, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f0 ON ext_events(city_unit_id, status, sourced, topic, ward_code, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f1 ON ext_events(city_unit_id, status, sourced, topic, ward_code, fee_state, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f2 ON ext_events(city_unit_id, status, sourced, topic, ward_code, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f3 ON ext_events(city_unit_id, status, sourced, topic, ward_code, fee_state, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f4 ON ext_events(city_unit_id, status, sourced, topic, ward_code, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f5 ON ext_events(city_unit_id, status, sourced, topic, ward_code, fee_state, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f6 ON ext_events(city_unit_id, status, sourced, topic, ward_code, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f7 ON ext_events(city_unit_id, status, sourced, topic, ward_code, fee_state, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f8 ON ext_events(city_unit_id, status, sourced, topic, ward_code, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f9 ON ext_events(city_unit_id, status, sourced, topic, ward_code, fee_state, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f10 ON ext_events(city_unit_id, status, sourced, topic, ward_code, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f11 ON ext_events(city_unit_id, status, sourced, topic, ward_code, fee_state, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f12 ON ext_events(city_unit_id, status, sourced, topic, ward_code, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f13 ON ext_events(city_unit_id, status, sourced, topic, ward_code, fee_state, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f14 ON ext_events(city_unit_id, status, sourced, topic, ward_code, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_tw_f15 ON ext_events(city_unit_id, status, sourced, topic, ward_code, fee_state, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f0 ON ext_events(city_unit_id, status, sourced, category_key, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f1 ON ext_events(city_unit_id, status, sourced, category_key, fee_state, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f2 ON ext_events(city_unit_id, status, sourced, category_key, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f3 ON ext_events(city_unit_id, status, sourced, category_key, fee_state, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f4 ON ext_events(city_unit_id, status, sourced, category_key, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f5 ON ext_events(city_unit_id, status, sourced, category_key, fee_state, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f6 ON ext_events(city_unit_id, status, sourced, category_key, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f7 ON ext_events(city_unit_id, status, sourced, category_key, fee_state, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f8 ON ext_events(city_unit_id, status, sourced, category_key, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f9 ON ext_events(city_unit_id, status, sourced, category_key, fee_state, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f10 ON ext_events(city_unit_id, status, sourced, category_key, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f11 ON ext_events(city_unit_id, status, sourced, category_key, fee_state, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f12 ON ext_events(city_unit_id, status, sourced, category_key, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f13 ON ext_events(city_unit_id, status, sourced, category_key, fee_state, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f14 ON ext_events(city_unit_id, status, sourced, category_key, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_c_f15 ON ext_events(city_unit_id, status, sourced, category_key, fee_state, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f0 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f1 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, fee_state, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f2 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f3 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, fee_state, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f4 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f5 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, fee_state, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f6 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f7 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, fee_state, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f8 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f9 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, fee_state, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f10 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f11 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, fee_state, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f12 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f13 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, fee_state, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f14 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_list_cw_f15 ON ext_events(city_unit_id, status, sourced, category_key, ward_code, fee_state, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_fee_state ON ext_events(city_unit_id, status, sourced, fee_state, starts_at, event_id, fee_free);
CREATE INDEX IF NOT EXISTS ext_events_page_kids ON ext_events(city_unit_id, status, sourced, kids_flag, starts_at, event_id, kids);
CREATE INDEX IF NOT EXISTS ext_events_page_rain ON ext_events(city_unit_id, status, sourced, rain_flag, starts_at, event_id, indoor);
CREATE INDEX IF NOT EXISTS ext_events_page_noreserve ON ext_events(city_unit_id, status, sourced, noreserve_flag, starts_at, event_id, apply_required);
CREATE INDEX IF NOT EXISTS ext_events_page_ward ON ext_events(city_unit_id, status, sourced, ward_code, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_page_category ON ext_events(city_unit_id, status, sourced, category_key, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_new_count_base ON ext_events(city_unit_id, status, sourced, topic, fee_state, kids_flag, rain_flag, noreserve_flag, rep_first_seen_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_new_count_ward ON ext_events(city_unit_id, status, sourced, ward_code, topic, fee_state, kids_flag, rain_flag, noreserve_flag, rep_first_seen_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_new_count_category ON ext_events(city_unit_id, status, sourced, category_key, topic, fee_state, kids_flag, rain_flag, noreserve_flag, rep_first_seen_at, event_id);
CREATE INDEX IF NOT EXISTS ext_events_new_count_ward_category ON ext_events(city_unit_id, status, sourced, ward_code, category_key, topic, fee_state, kids_flag, rain_flag, noreserve_flag, rep_first_seen_at, event_id);

CREATE TABLE IF NOT EXISTS ext_event_city_ready (
  city_unit_id TEXT PRIMARY KEY,
  ready_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ext_event_days (
  city_unit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  event_id TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  fee_free INTEGER,
  kids INTEGER,
  indoor INTEGER,
  apply_required INTEGER,
  topic TEXT NOT NULL DEFAULT 'other',
  rep_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, day, scope_key, event_id)
);
CREATE INDEX IF NOT EXISTS ext_event_days_event ON ext_event_days(city_unit_id, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f0 ON ext_event_days(city_unit_id, day, scope_key, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f1 ON ext_event_days(city_unit_id, day, scope_key, fee_state, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f2 ON ext_event_days(city_unit_id, day, scope_key, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f3 ON ext_event_days(city_unit_id, day, scope_key, fee_state, kids_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f4 ON ext_event_days(city_unit_id, day, scope_key, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f5 ON ext_event_days(city_unit_id, day, scope_key, fee_state, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f6 ON ext_event_days(city_unit_id, day, scope_key, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f7 ON ext_event_days(city_unit_id, day, scope_key, fee_state, kids_flag, rain_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f8 ON ext_event_days(city_unit_id, day, scope_key, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f9 ON ext_event_days(city_unit_id, day, scope_key, fee_state, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f10 ON ext_event_days(city_unit_id, day, scope_key, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f11 ON ext_event_days(city_unit_id, day, scope_key, fee_state, kids_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f12 ON ext_event_days(city_unit_id, day, scope_key, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f13 ON ext_event_days(city_unit_id, day, scope_key, fee_state, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f14 ON ext_event_days(city_unit_id, day, scope_key, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);
CREATE INDEX IF NOT EXISTS ext_event_days_f15 ON ext_event_days(city_unit_id, day, scope_key, fee_state, kids_flag, rain_flag, noreserve_flag, starts_at, event_id);

CREATE TABLE IF NOT EXISTS ext_event_wards (
  city_unit_id TEXT NOT NULL,
  ward_code TEXT NOT NULL,
  ward_name TEXT NOT NULL DEFAULT '',
  n INTEGER NOT NULL,
  PRIMARY KEY (city_unit_id, ward_code)
);

CREATE TABLE IF NOT EXISTS ext_event_counts (
  city_unit_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_ward_counts (
  city_unit_id TEXT NOT NULL,
  ward_code TEXT NOT NULL,
  ward_name TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, ward_code, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_category_counts (
  city_unit_id TEXT NOT NULL,
  category_chip TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, category_chip, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_ward_category_counts (
  city_unit_id TEXT NOT NULL,
  ward_code TEXT NOT NULL,
  category_chip TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, ward_code, category_chip, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_day_counts (
  city_unit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, day, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_day_ward_counts (
  city_unit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  ward_code TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, day, ward_code, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_day_category_counts (
  city_unit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  category_chip TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, day, category_chip, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_day_ward_category_counts (
  city_unit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  ward_code TEXT NOT NULL,
  category_chip TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, day, ward_code, category_chip, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_start_counts (
  city_unit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, day, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_start_ward_counts (
  city_unit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  ward_code TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, day, ward_code, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_start_category_counts (
  city_unit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  category_chip TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, day, category_chip, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);

CREATE TABLE IF NOT EXISTS ext_event_start_ward_category_counts (
  city_unit_id TEXT NOT NULL,
  day TEXT NOT NULL,
  ward_code TEXT NOT NULL,
  category_chip TEXT NOT NULL,
  topic TEXT NOT NULL,
  fee_state TEXT NOT NULL,
  kids_flag INTEGER NOT NULL,
  rain_flag INTEGER NOT NULL,
  noreserve_flag INTEGER NOT NULL,
  n INTEGER NOT NULL,
  min_first_seen_at TEXT NOT NULL DEFAULT '',
  max_first_seen_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (city_unit_id, day, ward_code, category_chip, topic, fee_state, kids_flag, rain_flag, noreserve_flag)
);
