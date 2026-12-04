-- A merge is active while reverted_at is NULL. Ledger rows are never deleted.
ALTER TABLE reference_duplicate_merges ADD COLUMN reverted_at TEXT;
ALTER TABLE reference_duplicate_merges ADD COLUMN reverted_by_user_id TEXT;
