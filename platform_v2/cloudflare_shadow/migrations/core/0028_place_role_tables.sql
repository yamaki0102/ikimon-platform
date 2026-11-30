-- Additive migration for place role claims, signals, and domain verification checks.
-- Applied only by Noah after review; never DROP/DELETE/unconditional UPDATE.

INSERT INTO zukan_predicate_definitions (
  predicate_uri,
  predicate_version,
  value_type,
  cardinality,
  polarity_mode,
  temporal_profile
)
SELECT
  v.predicate_uri,
  v.predicate_version,
  v.value_type,
  v.cardinality,
  v.polarity_mode,
  v.temporal_profile
FROM (
  SELECT 'zukan:place.steward' AS predicate_uri, 1 AS predicate_version, 'reference' AS value_type, 'many' AS cardinality, 'positive_or_negative' AS polarity_mode, 'valid_time' AS temporal_profile
  UNION ALL
  SELECT 'zukan:place.activity_org', 1, 'reference', 'many', 'positive_or_negative', 'valid_time'
  UNION ALL
  SELECT 'zukan:place.contact', 1, 'json', 'many', 'positive_or_negative', 'valid_time'
) AS v
WHERE NOT EXISTS (
  SELECT 1
    FROM zukan_predicate_definitions AS existing
   WHERE existing.predicate_uri = v.predicate_uri
     AND existing.predicate_version = v.predicate_version
);

CREATE TRIGGER IF NOT EXISTS trg_zukan_place_role_time_required
BEFORE INSERT ON zukan_claim_revisions
WHEN NEW.predicate_uri LIKE 'zukan:place.%'
 AND (
   NEW.valid_from IS NULL
   OR NEW.observed_at IS NULL
   OR julianday(NEW.valid_from) IS NULL
   OR julianday(NEW.observed_at) IS NULL
 )
BEGIN
  SELECT RAISE(ABORT, 'zukan_place_role_time_required');
END;

CREATE TABLE IF NOT EXISTS place_role_signals (
  signal_id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES zukan_claims(claim_id),
  user_id TEXT NOT NULL,
  signal_kind TEXT NOT NULL CHECK (signal_kind IN ('propose', 'agree', 'disagree')),
  as_of TEXT NOT NULL,
  created_at TEXT NOT NULL,
  withdrawn_at TEXT,
  UNIQUE (claim_id, user_id, signal_kind)
);

CREATE TABLE IF NOT EXISTS place_role_domain_checks (
  check_id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES zukan_claims(claim_id),
  source_kind TEXT NOT NULL CHECK (
    source_kind IN ('google_maps_listing', 'apple_maps_listing', 'official_site', 'corporate_number_site', 'municipal_list')
  ),
  source_url_sha256 TEXT NOT NULL CHECK (length(source_url_sha256) = 64),
  source_host TEXT NOT NULL,
  observed_site_domain TEXT,
  org_email_domain TEXT,
  listing_name_match INTEGER CHECK (listing_name_match IN (0, 1)),
  result TEXT NOT NULL CHECK (result IN ('match', 'mismatch', 'no_website', 'unreadable', 'free_mail', 'name_mismatch')),
  checker TEXT NOT NULL CHECK (checker IN ('ai_browser', 'auto')),
  policy_version TEXT NOT NULL,
  checked_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_place_role_signals_claim ON place_role_signals (claim_id, withdrawn_at);
CREATE INDEX IF NOT EXISTS idx_place_role_domain_checks_claim ON place_role_domain_checks (claim_id, checked_at DESC);
