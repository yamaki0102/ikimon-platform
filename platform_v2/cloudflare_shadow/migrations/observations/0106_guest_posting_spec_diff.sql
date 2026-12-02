CREATE TABLE IF NOT EXISTS guest_admit_counters (
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('pass_day', 'destination_day', 'source_day')),
  scope_key TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (scope_kind, scope_key, day)
);

ALTER TABLE guest_passes ADD COLUMN issue_source_hash TEXT;

ALTER TABLE guest_pass_destinations ADD COLUMN removed_at INTEGER;
ALTER TABLE guest_pass_destinations ADD COLUMN removed_by TEXT;

ALTER TABLE guest_handoff_codes ADD COLUMN consumed_reason TEXT;
