CREATE TABLE IF NOT EXISTS field_notebook_entries (
  entry_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,

  event_session_id TEXT,
  place_id TEXT,
  place_name_snapshot TEXT NOT NULL DEFAULT '',
  observed_date TEXT NOT NULL,
  date_precision TEXT NOT NULL DEFAULT 'day'
    CHECK (date_precision IN ('day', 'month', 'year')),
  observed_year INTEGER NOT NULL,
  observed_time_label TEXT NOT NULL DEFAULT '',
  visit_hint_key TEXT,

  notebook_title TEXT NOT NULL,
  notebook_page_ref TEXT NOT NULL DEFAULT '',
  source_recorded_on TEXT NOT NULL DEFAULT '',
  recorder_label TEXT NOT NULL DEFAULT '',
  source_provenance_text TEXT NOT NULL DEFAULT '',
  intake_channel TEXT NOT NULL DEFAULT 'manual_form'
    CHECK (intake_channel IN ('manual_form', 'scan_upload', 'json_api', 'paper_archive_migration')),

  body_text TEXT NOT NULL DEFAULT '',
  weather_note TEXT NOT NULL DEFAULT '',
  species_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(species_json)),
  participant_count INTEGER CHECK (participant_count IS NULL OR (participant_count >= 0 AND participant_count <= 100000)),
  raw_ocr_text TEXT,

  publication_state TEXT NOT NULL DEFAULT 'draft'
    CHECK (publication_state IN ('draft', 'published', 'withdrawn')),
  visibility_scope TEXT NOT NULL DEFAULT 'private'
    CHECK (visibility_scope IN ('private', 'event_participants', 'public')),
  published_at TEXT,
  published_by_user_id TEXT,
  withdrawn_at TEXT,

  pii_check_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (pii_check_status IN ('pending', 'clear', 'flagged')),
  sensitive_species_tier TEXT NOT NULL DEFAULT 'unknown'
    CHECK (sensitive_species_tier IN ('unknown', 'none', 'fine', 'coarse', 'withhold')),
  sensitive_species_list_version TEXT,
  sensitive_species_flag INTEGER NOT NULL DEFAULT 0 CHECK (sensitive_species_flag IN (0, 1)),
  safety_gate_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (safety_gate_status IN ('pending', 'pass', 'restrict_event_only', 'hold')),
  safety_gate_reason TEXT,

  last_corrected_by_user_id TEXT,
  last_corrected_by_label TEXT NOT NULL DEFAULT '',
  correction_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CHECK (publication_state <> 'published' OR published_at IS NOT NULL),
  CHECK (publication_state <> 'withdrawn' OR withdrawn_at IS NOT NULL),
  CHECK (visibility_scope <> 'event_participants' OR event_session_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_field_notebook_entries_event
  ON field_notebook_entries (event_session_id, publication_state, visibility_scope, observed_date DESC);

CREATE INDEX IF NOT EXISTS idx_field_notebook_entries_owner
  ON field_notebook_entries (owner_user_id, publication_state, observed_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_field_notebook_entries_place_date
  ON field_notebook_entries (place_id, publication_state, visibility_scope, observed_year DESC, observed_date DESC);

CREATE TABLE IF NOT EXISTS field_notebook_pages (
  page_asset_id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES field_notebook_entries(entry_id) ON DELETE RESTRICT,
  page_order INTEGER NOT NULL DEFAULT 0 CHECK (page_order >= 0),
  original_object_key TEXT NOT NULL,
  public_derivative_key TEXT,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  width INTEGER,
  height INTEGER,
  sha256 TEXT NOT NULL,
  exif_scrub_state TEXT NOT NULL DEFAULT 'scrubbed' CHECK (exif_scrub_state IN ('scrubbed')),
  image_privacy_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (image_privacy_status IN ('pending', 'no_person_verified', 'redacted_verified', 'flagged', 'withheld')),
  image_privacy_method TEXT,
  image_privacy_verified_by TEXT,
  image_privacy_verified_at TEXT,
  public_display_consent INTEGER NOT NULL DEFAULT 0 CHECK (public_display_consent IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,

  CHECK (
    image_privacy_status NOT IN ('no_person_verified', 'redacted_verified')
    OR (image_privacy_method IS NOT NULL AND image_privacy_verified_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_field_notebook_pages_entry
  ON field_notebook_pages (entry_id, deleted_at, page_order ASC);

CREATE TABLE IF NOT EXISTS field_notebook_observation_links (
  link_id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES field_notebook_entries(entry_id) ON DELETE RESTRICT,
  observation_id TEXT NOT NULL,
  link_kind TEXT NOT NULL CHECK (link_kind IN ('promoted_observation', 'co_recorded_observation')),
  species_name TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (entry_id, observation_id, link_kind)
);

CREATE INDEX IF NOT EXISTS idx_field_notebook_obs_links_obs
  ON field_notebook_observation_links (observation_id);

CREATE TABLE IF NOT EXISTS field_notebook_audit (
  audit_id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES field_notebook_entries(entry_id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL,
  actor_label TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL CHECK (action IN (
    'create', 'edit', 'attach_page', 'remove_page',
    'verify_image_privacy', 'publish', 'unpublish', 'withdraw', 'safety_downgrade'
  )),
  detail_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail_json)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_field_notebook_audit_entry
  ON field_notebook_audit (entry_id, created_at DESC);
