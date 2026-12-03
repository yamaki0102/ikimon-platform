-- Event page #31 item 1: host display prefs and qualifications (additive only).
CREATE TABLE IF NOT EXISTS user_public_profile_prefs (
  user_id TEXT PRIMARY KEY,
  show_avatar_on_events INTEGER NOT NULL DEFAULT 0 CHECK (show_avatar_on_events IN (0, 1)),
  show_bio_on_events INTEGER NOT NULL DEFAULT 0 CHECK (show_bio_on_events IN (0, 1)),
  show_qualifications_on_events INTEGER NOT NULL DEFAULT 0 CHECK (show_qualifications_on_events IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_qualifications (
  qualification_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  issuer_name TEXT NOT NULL DEFAULT '',
  verification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected', 'revoked')),
  show_on_events INTEGER NOT NULL DEFAULT 1 CHECK (show_on_events IN (0, 1)),
  verified_by_user_id TEXT,
  verified_at TEXT,
  expires_at TEXT,
  verification_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_user_qualifications_user_status
  ON user_qualifications (user_id, verification_status, show_on_events);

CREATE INDEX IF NOT EXISTS idx_user_qualifications_pending
  ON user_qualifications (verification_status, created_at DESC);

CREATE TABLE IF NOT EXISTS user_qualification_audit (
  audit_id TEXT PRIMARY KEY,
  qualification_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  actor_user_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('submit', 'edit', 'verify', 'reject', 'revoke', 'toggle_show', 'delete')),
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_user_qualification_audit_qual
  ON user_qualification_audit (qualification_id, created_at DESC);
