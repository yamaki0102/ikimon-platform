DROP INDEX IF EXISTS idx_obs_event_sessions_feature_slug;

CREATE TABLE IF NOT EXISTS public_feature_entries (
  session_id TEXT PRIMARY KEY,
  organizer_user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  started_at TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_public_feature_entries_slug
  ON public_feature_entries (slug);
