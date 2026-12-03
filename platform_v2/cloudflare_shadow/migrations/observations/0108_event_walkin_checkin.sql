-- Event page #31 item 2: walk-in (no-account) day-of check-in and 8-character claim code.
-- Additive only (OBS_DB). Existing observation_event_participants / guest_* tables are untouched.
-- A claim code moves exactly one observation_event_participants row of one event; it never
-- reaches guest_passes or private photos. Only the keyed hash of a code is stored.

CREATE TABLE IF NOT EXISTS event_checkin_claim_codes (
  code_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'claimed', 'superseded', 'expired', 'revoked')),
  claimed_by_user_id TEXT,
  claimed_at TEXT,
  expires_at TEXT NOT NULL,
  issue_source_hash TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_event_checkin_claim_codes_participant
  ON event_checkin_claim_codes (participant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_event_checkin_claim_codes_session
  ON event_checkin_claim_codes (session_id, status, expires_at);

-- One counter table for issuance caps and failed-claim throttles. `bucket` is a JST day
-- (issue_*) or a UTC hour / UTC day (claim_fail_*). Counters never hold a code or a user name.
CREATE TABLE IF NOT EXISTS event_checkin_rate_counters (
  scope_kind TEXT NOT NULL
    CHECK (scope_kind IN (
      'issue_source_event_day',
      'issue_source_day',
      'issue_event_day',
      'claim_fail_user_hour',
      'claim_fail_user_day',
      'claim_fail_source_hour',
      'claim_fail_source_day'
    )),
  scope_key TEXT NOT NULL,
  bucket TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (scope_kind, scope_key, bucket)
);

-- Organizer / admin switch to stop walk-in check-in for one event immediately.
CREATE TABLE IF NOT EXISTS event_checkin_controls (
  session_id TEXT PRIMARY KEY,
  walkin_stopped INTEGER NOT NULL DEFAULT 0 CHECK (walkin_stopped IN (0, 1)),
  walkin_max_count INTEGER,
  stopped_by_user_id TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
