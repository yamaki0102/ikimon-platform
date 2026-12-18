CREATE TABLE IF NOT EXISTS photo_finding_question_releases (
  question_id TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  released INTEGER NOT NULL DEFAULT 0,
  released_at TEXT,
  note TEXT,
  PRIMARY KEY (question_id, rule_version)
);

CREATE VIEW IF NOT EXISTS released_photo_findings AS
SELECT f.run_id AS run_id, f.sha256 AS sha256, f.asset_id AS asset_id, f.record_id AS record_id,
  f.question_id AS question_id, f.status AS status, f.top_label AS top_label, f.top_p AS top_p,
  a.rule_version AS rule_version
FROM photo_findings f
JOIN photo_finding_adoptions a ON a.sha256 = f.sha256 AND a.question_id = f.question_id
JOIN photo_finding_question_releases r ON r.question_id = f.question_id AND r.rule_version = a.rule_version
WHERE a.adopted = 1
  AND a.needs_review = 0
  AND r.released = 1
  AND f.status = 'positive'
  AND f.sha256 NOT IN (SELECT sha256 FROM photo_pii_flags WHERE status = 'pending');

INSERT OR IGNORE INTO photo_finding_question_releases (question_id, rule_version, released, released_at, note) VALUES
  ('Q01', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q03', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q04', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q05', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q06', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q09', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q11', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q12', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q14', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q15', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q16', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q18', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q23', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q25', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q26', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q32', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q34', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q42', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q43', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q45', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q46', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration'),
  ('Q49', 'utsurikomi-rules-v1', 1, '2026-12-18T09:00:00Z', 'release tranche 1 (CTO 2026-12-18): zero audit errors, no boundary concentration');
