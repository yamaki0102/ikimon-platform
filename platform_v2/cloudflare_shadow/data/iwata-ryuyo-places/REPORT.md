# 竜洋昆虫自然観察公園 取り込みデータまとめ

- 生成バッチID (`importBatch`): `iwata-ryuyo-20261214`
- 出力SQL: [import.sql](./import.sql)（1件・`INSERT OR IGNORE`・既存の取り込みと同一スキーマ形式）
- ロールバックSQL: [rollback.sql](./rollback.sql)（該当 `importBatch` の `published` を `private` へ戻す）

## 対象と出典

- 名称：竜洋昆虫自然観察公園（磐田市公式の施設ガイド・当園公式サイト https://ryu-yo.jp/ で確認）
- 所在地：〒438-0214 静岡県磐田市大中瀬320-1（磐田市公式サイトの施設ガイドで確認）
- 位置：OpenStreetMap way 530835577（leisure=park、同名一致）の輪郭をそのまま採用。面積 約2.09ha。既存バッチの基準で `verification_status = 'source_verified'` とする
- 旧面（production_import_field_detail_readmodel）に同名の地点 `372eafbd-ea9c-4b2f-ab5f-434b81b928b2` があり、公開座標（34.67, 137.84）は本輪郭の内側と整合する

## 残る現地確認事項（取り込みの前提にはしない）

- 受付・集合地点の正確な位置（観察会の public_page.meeting_point に入る情報で、場所そのものの登録とは別）
- 園内の細部の案内は、2027年1月の訪問・下見で確認する

## 適用時の訂正（2026-12-14）

- place_policies の行（place_visibility='public'）が初版 import.sql から漏れており、適用後に追加した（場所ページの公開判定に必須）。
- place_source_references.source_id は読み取り側の形式に合わせ 'way:530835577' が正（'osm:way:...' では場所ページが 503 になる）。
- validation_details_json は NOT NULL のため '{}' を明示する。
- 本番適用済み：places／place_source_references／place_boundaries／place_policies 各1件。場所ページ https://zukan.earth/ja/places/plc_1a1d78bab204759b が 200 で表示され、観察会の入口リンクも出ている。
