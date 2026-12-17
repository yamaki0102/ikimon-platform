# 監査依頼（再々監査）：記録の完全削除 — 再監査FAIL修正の確認（コミット 193a3b7c）

対象リポジトリの作業ツリー（このランに渡されたツリー）で、`platform_v2/cloudflare_shadow/src/recordDeletion.ts` と `recordDeletion.test.ts`（ブランチ ai/record-delete-core、コミット 193a3b7c）を監査してください。実装の書き換えはしないでください（監査と再現テストのみ。再現テストは一時ファイルで実行し、最後に消してツリーをクリーンに戻してください）。

## 前回（再監査 audit-record-delete-b）のFAILと今回の修正

1. **LIKE誤爆** → OCCURRENCE_MATCH を `substr` による大小文字区別の完全プレフィックス照合へ変更（バインド3個）。テストに危険ID負例（`_`40個のIDで他記録を消す／大文字小文字違いのUUID）を追加。
2. **observation_environment_records 残存** → record_id 一覧から外し、OCCURRENCE_MATCH（occurrence_id の occ 形式・生形式の両方）で削除。
3. **FK順序3件** → occurrence_projection_versions を claims/lifecycle より前へ（バッチ内先頭側）。observation_identification_claims は一覧から外し record_observations の後へ明示削除。record_reading_revisions は voids の後に seq 降順で1行ずつ削除。さらに削除フェーズ全体を D1 batch（単一トランザクション）で実行し、部分削除状態を防ぐ。
4. **残存参照5件** → guide_session_public_summary（representative_guide_record_id）、guide_unlocks（source_visit_id／source_occurrence_id 照合）、stewardship_actions（linked_visit_id）、place_content_items（user_memory_entry_id）、legacy_r2_import_ledger（asset_id）を削除対象へ追加。
5. **テストのカバレッジ** → claims＋lifecycle＋projection の連鎖、revision 2段チェーン、envrec 2形式、上記残存参照5件、guide 子表4件（corrections／latency／promotion／receipts）、place_memory_hidden_entries／reports を seed＋assert に追加。加えて**スキーマ完全性ガード**テストを新設：全 migration 適用後の全テーブルを列挙し、記録参照系の列を持つテーブルが「カスケード定義済み」か「理由つき除外（GUARD_EXCLUDED）」のどちらかであることを機械検証する。

## 必須確認項目

1. **実効経路の追跡**：preview→execute の認可・nonce・処理順に後退が無いこと。
2. **敵対的確認**：
   - substr 照合が本当に安全か（`_`・`%`・大文字小文字・コロン入りIDで再現を試みること）
   - バッチ化で新たに壊れた順序・非 deferrable な RESTRICT FK の取りこぼしが無いか（claims／projection／revisions の再現を今回のコードで試すこと）
   - envrec の両形式が消えること
   - 残存参照5件が消えること。GUARD_EXCLUDED の7件の除外理由が正しいか（本当に記録由来でないか実コードで確認すること。特に field_notebook 系と gbif_edition_members）
   - バッチ失敗時に部分状態が残らないこと（テストハーネスの batch は BEGIN＋defer_foreign_keys＋COMMIT/ROLLBACK で模倣している。本番 D1 batch の意味論とずれが無いか）
3. **テスト実行**：`recordDeletion.test.ts` を実行し、件数と内訳（8件想定）を報告すること。

## 出力

項目ごとに PASS／FAIL と根拠（ファイル:行、再現結果）。FAIL の場合は最小修正案。
