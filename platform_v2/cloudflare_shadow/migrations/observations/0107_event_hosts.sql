-- Event page #31 item 1: event hosts with consent (additive only).
CREATE TABLE IF NOT EXISTS observation_event_hosts (
  host_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  host_role TEXT NOT NULL CHECK (host_role IN ('organizer', 'guide')),
  role_label TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  consent_status TEXT NOT NULL DEFAULT 'invited'
    CHECK (consent_status IN ('invited', 'accepted', 'declined')),
  added_by_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (session_id, user_id, host_role)
);

CREATE INDEX IF NOT EXISTS idx_obs_event_hosts_session
  ON observation_event_hosts (session_id, consent_status, host_role, sort_order);

CREATE INDEX IF NOT EXISTS idx_obs_event_hosts_user
  ON observation_event_hosts (user_id, consent_status);
