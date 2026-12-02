# RESULT: 記録データ段階1の不足の直し（描画経路と公開JSON）

- 作業日時: 2026-12-03
- 作業枝: `ain/stage1-render`（分岐元 `46540562`）
- 作業ツリー: `~/zukan-factory/stage1-wt`
- 移行・PR・出荷: 未作成（仕様どおり対象外）

## 実施内容

### 不足1：新描画経路の並び順（コミット `9978a6c3`）
- `platform_v2/cloudflare_shadow/src/observationFirstRecordDetailHtml.ts`
  - 撮影情報（`<details class="of-capture" open>`）を `<details class="of-reading">`（折りたたみ詳細）から取り出し、`この場所のようす（5欄）` の直後・`近くの記録` の直前へ配置。
  - 固定順 `写真 → 題名・日時 → 見つかったもの → AIの一文 → この場所のようす5欄 → 撮影情報 → 近くの記録` を確定。
  - `.of-panel .of-capture` に余白スタイルを付与。
- `platform_v2/cloudflare_shadow/src/observationFirstRecordDetailHtml.test.ts`
  - 並び順検証（`orderMarks`・本人表示順テスト）に `class="of-capture"` を組み込み、5欄の直後・近くの記録の直前に出ることを固定。
  - 護岸と草だけの動画テストで、固定順（メディア → 題名・日時 → この動画から見つかったもの → AIの一文＋注記 → この場所のようす5欄＋注記 → 撮影情報 → 近くの記録）と `of-reading` 内に `of-capture` が入らないことを固定。

### 不足3：公開JSONのフラグ依存撤去と `aiNote` 追加（コミット `06aaea54`）
- `platform_v2/cloudflare_shadow/src/recordPageSections.ts`
  - 固定順定数 `RECORD_PAGE_SECTION_ORDER`（`["media", "title_datetime", "found", "ai_note", "place", "capture", "nearby"]`）と AI 注記定数（`題名とこの文章はAIが作成しました` / `この文章はAIが作成しました` / `この場所のようすはAIが読み取りました`）を追加。
  - `buildRecordPageAiNote` を追加し、HTML側と同じ検証（`finalizeVisibleAiNoteSlots`・非オーナー時の枠3除外）と同じ注記ルールで `aiNote`（`{ text, slots, disclosure }` または `null`）を生成。
  - `recordPageSectionsJson` に `sectionOrder`、`media[].placeDisclosure`、`aiNote` を出力。
- `platform_v2/cloudflare_shadow/src/index.ts`
  - `getPublicObservationDetailJson` から暫定フラグ `RECORD_PAGE_PER_MEDIA_PROTOTYPE_ENABLED` への依存を除去し、`recordPage` と `aiNote` をフラグ非依存で常時出力（フラグ定義ファイル・`wrangler.jsonc` は対象外のため未変更）。
  - HTML新経路の `recordPageReading` 読み込みからも同暫定フラグ依存を除去。
  - `getPublicObservationDetailJson` で HTML と同じ対象判定（`publicDetailAllowsAiNote`・保護記録・カスタム題名有無）を通して `observation.aiNote` と `observation.recordPage.aiNote` を返却。
- `platform_v2/cloudflare_shadow/src/recordPageSections.test.ts`
  - `buildRecordPageAiNote` と `recordPageSectionsJson` の単体テストを追加。

### 不足2：旧描画経路への固定順・読み取り・AIの一文・写真切替連動の適用（コミット `3f431fab`）
- `platform_v2/cloudflare_shadow/src/index.ts`
  - `getPublicObservationDetailPage` の旧経路フォールバックでも `readRecordReading`・`publicSafetyGateForObservation`・`loadRecordAiNoteForPage`・カスタム題名を読み込み、`renderPublicObservationDetailHtml` へ渡すように変更。
  - `renderPublicObservationDetailHtml` で `buildRecordPageSections` と `buildRecordPageAiNote` を使用し、固定順の節立てを適用：
    1. 写真・動画（`data-record-page-section="media"`、動画のみ記録では `<video controls>` を表示）
    2. 題名・日時（`data-record-page-section="title-datetime"`）
    3. この写真／動画から見つかったもの（`data-record-page-section="found"`、`data-of-media-panel`、生きもの・物を同格、状態・動画時間範囲つき）
    4. AIの一文（`data-record-page-section="ai-note"`、見出しなし、末尾「題名とこの文章はAIが作成しました」／カスタム題名時は「この文章はAIが作成しました」）
    5. この場所のようす5欄（`data-record-page-section="place"`、`data-of-media-panel`、末尾「この場所のようすはAIが読み取りました」）
    6. 撮影情報（`data-record-page-section="capture"`）
    7. 近くの記録（`data-record-page-section="nearby"`）
  - 写真切替（`renderImageGalleryScript` のサムネイルクリックおよび非polish時のメディア切替タブ）で、新経路と同じ `[data-of-media-panel]` の `hidden` 切替連動を実装。
- `platform_v2/cloudflare_shadow/src/observationFirstReaderCutoverContract.test.ts`
  - 旧経路フォールバック呼び出しの契約テストを更新。
- `platform_v2/cloudflare_shadow/src/recordPageSections.test.ts`
  - 実 SQLite D1 移行＋`worker.fetch` で、護岸と草だけの動画記録（生きもの0件・暫定フラグなし）が **新経路・旧経路・公開JSON** の3経路すべてで意味のある固定順節立て＋`aiNote`＋注記を返すテストを追加。
  - 旧経路での2枚写真切替（`data-of-media-panel` 連動とサムネイル切替スクリプト）のテストを追加。

## 検証結果

- 型チェック（`cd platform_v2/cloudflare_shadow && npm run check`）: **0件エラー**（exit 0）
- 対象テスト群（`recordPageSections.test.ts`, `observationFirstRecordDetailHtml.test.ts`, `observationFirstReaderCutoverContract.test.ts`, `recordReading.test.ts`, `recordReadingPhotos.test.ts`, `recordVideoReading.test.ts`, `recordAiNote.test.ts`, `zukanRecordDetailD.test.ts`, `mobile375Audit.test.ts`）: **157/157 合格**
- 全体テスト（`cd platform_v2/cloudflare_shadow && npm run test:quick`）: **2418件中 2389合格 / 28スキップ / 1件失敗（新規失敗 0件）**
  - 既存の1件失敗は `src/index.test.ts:10699`（`public observation detail route exposes a safe read page and JSON without exact coordinates` における `publicLocation.placeName` が `'赤池'` 対 `null` となる既知の分岐元 `7e96a590` 由来の不一致であり、本修正の変更対象外）。
- 変更ファイル数（分岐元 `46540562` 差分）: 対象6ファイルのみ（＋本 `RESULT-stage1-render.md`）。コード内説明コメント追加0件。

## 未実施・別段取り
- 本番環境での護岸＋草動画の到達確認（REACH行つき）は仕様どおり別段取り（本作業では出荷・PR・移行未実施）。

RUNWATCH_RESULT: completed
