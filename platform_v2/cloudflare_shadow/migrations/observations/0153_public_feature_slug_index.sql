CREATE UNIQUE INDEX IF NOT EXISTS idx_obs_event_sessions_feature_slug
  ON observation_event_sessions (json_extract(config_json, '$.feature.slug'))
  WHERE json_extract(config_json, '$.profile') = 'feature';
