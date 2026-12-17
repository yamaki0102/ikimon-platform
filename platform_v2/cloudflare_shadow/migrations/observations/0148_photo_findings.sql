CREATE TABLE IF NOT EXISTS photo_finding_runs (
  run_id TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  question_set_version TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  image_variant TEXT NOT NULL,
  image_resolution TEXT NOT NULL,
  preprocessing_version TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS photo_findings (
  run_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  asset_id TEXT,
  record_id TEXT,
  question_id TEXT NOT NULL,
  status TEXT NOT NULL,
  probs_json TEXT,
  top_label TEXT,
  top_p REAL,
  input_digest TEXT NOT NULL,
  model TEXT NOT NULL,
  question_set_version TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  image_variant TEXT NOT NULL,
  image_resolution TEXT NOT NULL,
  preprocessing_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (run_id, sha256, question_id),
  UNIQUE (sha256, input_digest, model, question_set_version, prompt_version, image_variant, image_resolution, preprocessing_version, question_id)
);

CREATE INDEX IF NOT EXISTS idx_photo_findings_sha ON photo_findings (sha256, question_id);
CREATE INDEX IF NOT EXISTS idx_photo_findings_record ON photo_findings (record_id, question_id);

CREATE TABLE IF NOT EXISTS photo_finding_photo_outcomes (
  run_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  outcome TEXT NOT NULL,
  asked_count INTEGER NOT NULL,
  answered_count INTEGER NOT NULL,
  PRIMARY KEY (run_id, sha256)
);

CREATE TABLE IF NOT EXISTS photo_finding_adoptions (
  sha256 TEXT NOT NULL,
  question_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  adopted INTEGER NOT NULL,
  needs_review INTEGER NOT NULL DEFAULT 0,
  review_reason TEXT,
  decided_at TEXT NOT NULL,
  PRIMARY KEY (sha256, question_id, rule_version)
);

CREATE TABLE IF NOT EXISTS photo_finding_conflict_pairs (
  question_a TEXT NOT NULL,
  question_b TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  note TEXT,
  PRIMARY KEY (question_a, question_b, rule_version)
);

CREATE TABLE IF NOT EXISTS photo_pii_flags (
  flag_id TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL,
  asset_id TEXT,
  record_id TEXT,
  run_id TEXT NOT NULL,
  p REAL NOT NULL,
  queue TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  UNIQUE (sha256, run_id)
);

CREATE INDEX IF NOT EXISTS idx_photo_pii_flags_queue ON photo_pii_flags (queue, status);
