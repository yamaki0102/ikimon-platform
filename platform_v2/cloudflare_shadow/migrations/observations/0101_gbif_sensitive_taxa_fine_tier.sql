-- Allow 'fine' in gbif_sensitive_taxa.tier while preserving all existing rows,
-- 0097 collection_risk columns, primary key, and foreign key to gbif_sensitive_list_versions.
-- Apply after 0085 and 0097 (and 0100 if collection_risk values are seeded first) in the
-- registered D1 migration transaction; do not execute individual statements or disable
-- foreign keys. The runner owns the transaction.

CREATE TABLE gbif_sensitive_taxa_fine_0101 (
  list_version TEXT NOT NULL REFERENCES gbif_sensitive_list_versions(list_version) ON DELETE RESTRICT,
  name_key TEXT NOT NULL CHECK (name_key <> ''),
  tier TEXT NOT NULL CHECK (tier IN ('fine', 'coarse', 'withhold')),
  collection_risk INTEGER NOT NULL DEFAULT 0,
  collection_risk_source TEXT,
  PRIMARY KEY (list_version, name_key)
);

CREATE TABLE gbif_sensitive_taxa_fine_0101_guard (
  known_schema INTEGER NOT NULL
    CONSTRAINT sensitive_taxa_0101_known_schema CHECK (known_schema = 1),
  no_inbound_foreign_keys INTEGER NOT NULL
    CONSTRAINT sensitive_taxa_0101_no_inbound_foreign_keys CHECK (no_inbound_foreign_keys = 1),
  no_dependent_triggers_or_views INTEGER NOT NULL
    CONSTRAINT sensitive_taxa_0101_no_dependent_triggers_or_views CHECK (no_dependent_triggers_or_views = 1),
  known_indexes INTEGER NOT NULL
    CONSTRAINT sensitive_taxa_0101_known_indexes CHECK (known_indexes = 1),
  complete_copy INTEGER NOT NULL DEFAULT 1
    CONSTRAINT sensitive_taxa_0101_complete_copy CHECK (complete_copy = 1)
);

INSERT INTO gbif_sensitive_taxa_fine_0101_guard (
  known_schema, no_inbound_foreign_keys, no_dependent_triggers_or_views, known_indexes
)
SELECT
  EXISTS (
    SELECT 1
    FROM sqlite_schema AS original
    JOIN sqlite_schema AS replacement
      ON replacement.type = 'table'
     AND replacement.name = 'gbif_sensitive_taxa_fine_0101'
    WHERE original.type = 'table'
      AND original.name = 'gbif_sensitive_taxa'
      AND substr(original.sql, 1, instr(original.sql, '(') - 1) IN (
        'CREATE TABLE gbif_sensitive_taxa ',
        'CREATE TABLE "gbif_sensitive_taxa" '
      )
      AND substr(original.sql, instr(original.sql, '(')) IN (
        substr(replacement.sql, instr(replacement.sql, '(')),
        replace(
          replace(
            replace(
              substr(replacement.sql, instr(replacement.sql, '(')),
              '''fine'', ', ''
            ),
            ',' || char(10) || '  collection_risk INTEGER NOT NULL DEFAULT 0,',
            ', collection_risk INTEGER NOT NULL DEFAULT 0,'
          ),
          ',' || char(10) || '  collection_risk_source TEXT,',
          ', collection_risk_source TEXT,'
        ),
        replace(
          replace(
            replace(
              substr(replacement.sql, instr(replacement.sql, '(')),
              '''fine'', ', ''
            ),
            ',' || char(10) || '  collection_risk INTEGER NOT NULL DEFAULT 0,' || char(10) || '  collection_risk_source TEXT,',
            ','
          ),
          'PRIMARY KEY (list_version, name_key)',
          'PRIMARY KEY (list_version, name_key), collection_risk INTEGER NOT NULL DEFAULT 0, collection_risk_source TEXT'
        )
      )
  ),
  NOT EXISTS (
    SELECT 1
    FROM sqlite_schema AS source_table
    WHERE source_table.type = 'table'
      AND lower(source_table.name) NOT IN (
        'gbif_sensitive_taxa',
        'gbif_sensitive_taxa_fine_0101',
        'gbif_sensitive_taxa_fine_0101_guard'
      )
      AND instr(lower(source_table.sql), 'gbif_sensitive_taxa') > 0
  ),
  NOT EXISTS (
    SELECT 1
    FROM sqlite_schema
    WHERE type IN ('trigger', 'view')
      AND (
        lower(tbl_name) = 'gbif_sensitive_taxa'
        OR instr(lower(sql), 'gbif_sensitive_taxa') > 0
      )
  ),
  (
    (SELECT count(*) FROM sqlite_schema
      WHERE type = 'index' AND tbl_name = 'gbif_sensitive_taxa') = 1
    AND (SELECT count(*) FROM sqlite_schema
      WHERE type = 'index' AND tbl_name = 'gbif_sensitive_taxa'
        AND sql IS NULL
        AND name = 'sqlite_autoindex_gbif_sensitive_taxa_1') = 1
  );

INSERT INTO gbif_sensitive_taxa_fine_0101 (
  rowid, list_version, name_key, tier, collection_risk, collection_risk_source
)
SELECT
  rowid, list_version, name_key, tier, collection_risk, collection_risk_source
FROM gbif_sensitive_taxa;

UPDATE gbif_sensitive_taxa_fine_0101_guard
SET complete_copy = (
  (SELECT count(*) FROM gbif_sensitive_taxa)
    = (SELECT count(*) FROM gbif_sensitive_taxa_fine_0101)
  AND NOT EXISTS (
    SELECT rowid, list_version, name_key, tier, collection_risk, collection_risk_source
    FROM gbif_sensitive_taxa
    EXCEPT
    SELECT rowid, list_version, name_key, tier, collection_risk, collection_risk_source
    FROM gbif_sensitive_taxa_fine_0101
  )
);

DROP TABLE gbif_sensitive_taxa;
ALTER TABLE gbif_sensitive_taxa_fine_0101 RENAME TO gbif_sensitive_taxa;
DROP TABLE gbif_sensitive_taxa_fine_0101_guard;

UPDATE gbif_sensitive_taxa
SET tier = 'fine'
WHERE tier = 'coarse'
  AND name_key IN (
    'ミズオオバコ',
    'ottelia alismoides',
    'ミズマツバ',
    'rotala mexicana',
    'イヌノフグリ',
    'veronica polita subsp. lilacina',
    'イヌセンブリ',
    'swertia tosaensis',
    'マルバノサワトウガラシ',
    'deinostema adenocaulum',
    'コギシギシ',
    'rumex dentatus subsp. nipponicus',
    'ホソバツルリンドウ',
    'pterygocalyx volubilis',
    'スブタ',
    'blyxa echinosperma'
  );

-- ============================================================================
-- 適用後の読み戻し確認 SQL（コメント）
-- 適用前・適用後に読み取り専用で実行し、総行数・tier 分布・collection_risk 分布が
-- 適用前と完全一致すること、および 'fine' の行が CHECK 制約で弾かれないことを確認する。
-- ============================================================================
--
-- 1. 総行数・active リスト版の確認（適用前後の値が一致すること）
-- SELECT
--   (SELECT COUNT(*) FROM gbif_sensitive_taxa) AS total_taxa_rows,
--   (SELECT list_version FROM gbif_sensitive_list_versions WHERE status = 'active' LIMIT 1) AS active_list_version;
--
-- 2. tier 分布・collection_risk 分布の確認（適用前後の値が一致すること）
-- SELECT
--   list_version,
--   tier,
--   COUNT(*) AS row_count,
--   SUM(CASE WHEN collection_risk = 1 THEN 1 ELSE 0 END) AS collection_risk_1_count,
--   SUM(CASE WHEN collection_risk_source IS NOT NULL THEN 1 ELSE 0 END) AS source_nonnull_count
-- FROM gbif_sensitive_taxa
-- GROUP BY list_version, tier
-- ORDER BY list_version, tier;
--
-- 3. 再作成後のスキーマ定義・インデックス・一時表残留ゼロの確認
--    （CHECK (tier IN ('fine', 'coarse', 'withhold')) があり、fine_0101 / guard が 0 件であること）
-- SELECT type, name, tbl_name, sql
-- FROM sqlite_schema
-- WHERE tbl_name = 'gbif_sensitive_taxa'
--    OR name LIKE '%fine_0101%'
-- ORDER BY type, name;
--
-- 4. 'fine' の行を 1 件入れて弾かれないことの確認手順
--    （※ 本番 D1 へは書き込まず、ローカル D1 または検証用コピー DB で実施する。
--       本番適用直後に確認する場合は必ず直前に D1 Time Travel ブックマークを取得し、
--       確認後に同一 list_version / name_key を削除して元に戻すこと。）
--
--   (a) ローカル検証（トランザクション内で INSERT → SELECT → ROLLBACK）:
--   BEGIN;
--   INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier)
--   SELECT list_version, '__verify_fine_tier_0101__', 'fine'
--   FROM gbif_sensitive_list_versions
--   WHERE status = 'active'
--   LIMIT 1;
--   SELECT list_version, name_key, tier, collection_risk, collection_risk_source
--   FROM gbif_sensitive_taxa
--   WHERE name_key = '__verify_fine_tier_0101__';
--   ROLLBACK;
--
--   (b) もし wrangler d1 execute 経由（単文実行で BEGIN/ROLLBACK を跨げない環境）で
--       テスト用ローカル DB に対して確認する場合は、INSERT → SELECT → DELETE で戻す:
--   INSERT INTO gbif_sensitive_taxa (list_version, name_key, tier)
--   SELECT list_version, '__verify_fine_tier_0101__', 'fine'
--   FROM gbif_sensitive_list_versions
--   WHERE status = 'active'
--   LIMIT 1;
--   SELECT list_version, name_key, tier
--   FROM gbif_sensitive_taxa
--   WHERE name_key = '__verify_fine_tier_0101__';
--   DELETE FROM gbif_sensitive_taxa
--   WHERE name_key = '__verify_fine_tier_0101__';
