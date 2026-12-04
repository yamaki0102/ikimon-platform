-- Allow a revision author to withdraw their own proposal / agreement / objection.
-- SQLite cannot alter a CHECK constraint, so the voids table (0084) is rebuilt.
CREATE TABLE record_reading_revision_voids_new (
  revision_id TEXT PRIMARY KEY REFERENCES record_reading_revisions(revision_id) ON DELETE RESTRICT,
  item_id TEXT NOT NULL REFERENCES record_reading_items(item_id) ON DELETE RESTRICT,
  actor_id TEXT,
  reason TEXT NOT NULL CHECK (reason IN ('account_voided', 'operator', 'self_withdrawn')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO record_reading_revision_voids_new (revision_id, item_id, actor_id, reason, created_by, created_at)
SELECT revision_id, item_id, actor_id, reason, created_by, created_at FROM record_reading_revision_voids;

DROP TABLE record_reading_revision_voids;

ALTER TABLE record_reading_revision_voids_new RENAME TO record_reading_revision_voids;

CREATE INDEX idx_reading_voids_item ON record_reading_revision_voids (item_id);
CREATE INDEX idx_reading_voids_actor ON record_reading_revision_voids (actor_id);
