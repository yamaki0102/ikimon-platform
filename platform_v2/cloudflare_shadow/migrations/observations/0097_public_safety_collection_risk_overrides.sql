ALTER TABLE gbif_sensitive_taxa ADD COLUMN collection_risk INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gbif_sensitive_taxa ADD COLUMN collection_risk_source TEXT;

CREATE TABLE IF NOT EXISTS public_safety_overrides (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL CHECK (target_type IN ('name_key', 'place')),
  target_key TEXT NOT NULL CHECK (target_key <> ''),
  effect TEXT NOT NULL DEFAULT 'withhold' CHECK (effect IN ('withhold')),
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  lifted_at INTEGER,
  lifted_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_public_safety_overrides_active_target
  ON public_safety_overrides (target_type, target_key)
  WHERE lifted_at IS NULL AND effect = 'withhold';
