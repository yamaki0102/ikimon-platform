CREATE TABLE gbif_consent_events_new (
  consent_id TEXT PRIMARY KEY CHECK (length(consent_id) = 36),
  record_runtime TEXT NOT NULL DEFAULT 'cloudflare_d1' CHECK (record_runtime IN ('postgresql', 'cloudflare_d1', 'import')),
  record_id TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('data', 'media')),
  asset_id TEXT NOT NULL DEFAULT '',
  decision TEXT NOT NULL CHECK (decision IN ('on', 'off')),
  license_uri TEXT NOT NULL,
  attribution_alias TEXT,
  notice_version TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  supersedes_id TEXT REFERENCES gbif_consent_events_new(consent_id) ON DELETE RESTRICT,
  decided_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (record_runtime, record_id, request_id),
  CHECK (
    (scope = 'data' AND asset_id = '' AND license_uri = 'https://creativecommons.org/publicdomain/zero/1.0/')
    OR (scope = 'media' AND asset_id <> '' AND license_uri = 'https://creativecommons.org/licenses/by/4.0/')
  ),
  CHECK (decision = 'off' OR scope = 'media' OR (attribution_alias IS NOT NULL AND length(attribution_alias) BETWEEN 1 AND 40))
);

INSERT INTO gbif_consent_events_new (consent_id, record_runtime, record_id, scope, asset_id, decision, license_uri, attribution_alias, notice_version, actor_id, request_id, supersedes_id, decided_at)
SELECT consent_id, record_runtime, record_id, scope, asset_id, decision, license_uri, attribution_alias, notice_version, actor_id, request_id, supersedes_id, decided_at FROM gbif_consent_events ORDER BY decided_at;

DROP TABLE gbif_consent_events;

ALTER TABLE gbif_consent_events_new RENAME TO gbif_consent_events;

CREATE UNIQUE INDEX idx_gbif_consent_root ON gbif_consent_events (record_runtime, record_id, scope, asset_id) WHERE supersedes_id IS NULL;
CREATE UNIQUE INDEX idx_gbif_consent_successor ON gbif_consent_events (supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE INDEX idx_gbif_consent_record ON gbif_consent_events (record_runtime, record_id, scope, decided_at);
