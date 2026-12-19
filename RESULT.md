# RESULT — 単位⑦ 求人（一覧）

## 特定した描画ファイル（実コード実測・本番経路）

- 求人一覧（市区町村: `/{lang}/regions/jp/shizuoka/<city>/jobs`、都道府県: `/ja/regions/jp/shizuoka/jobs`）
  - ルーティング: `platform_v2/cloudflare_shadow/src/index.ts`
    - 都道府県: `slugMatch` の `resolved.level === "pref" && slugSuffix === "/jobs"` から `handleRegionJobsRoute(..., "pref")`
    - 市区町村: `resolved.level === "city" && slugSuffix === "/jobs"` から `handleRegionJobsRoute(...)`
    - `handleRegionJobsRoute` で `page` クエリを読み、一覧データと都市ナビを渡して `renderRegionJobsPage` を呼ぶ。
  - 描画: `platform_v2/cloudflare_shadow/src/externalAggregation/regionJobsPage.ts`
    - `renderRegionJobsPage`（通常／0件／多数、市区町村／都道府県）
    - `renderJobRow`（求人の行）、`renderJobAd`（広告枠）
  - データ読み込み・並び・出典: `platform_v2/cloudflare_shadow/src/externalAggregation/jobs.ts`
    - `loadRegionJobList` / `loadPrefectureJobList`（一覧用。確認日順＋題の五十音順）
    - `loadJobCityNav`（「場所から探す」の市区町村ナビ）
    - `loadRefs`（出典ごとの URL・名前・確認日）、`jobCardSources`、`sortJobListItems`、`sourceConfirmedDay`
    - 既存の地域トップ／フロント／町ページの棚は `loadRegionJobShelf`・`renderRegionJobShelf`・`renderJobCard` のまま（今回の対象外として描画変更なし）。
  - 関連ページ: `platform_v2/cloudflare_shadow/src/externalAggregation/jobsAboutPage.ts`
    - 表示順の説明を新しい並びに合わせ、一覧の下部リンク先アンカー `#corrections` / `#operator` を追加。

## 見本・briefとの差分で適用したもの

- ヘッダーを `静岡県 ＞ 浜松市 ＞ 求人` のパンくず、h1「浜松市の求人」に変更（都道府県面は h1「静岡県の求人」）。
- 「場所から探す」の市区町村ピルを追加。選択中の市区町村に `is-on` と `aria-current="true"` を付け、件数はピルに出さない。並びは実データの有効求人数順＋現在の市区町村。
- 説明文を公開文言どおり適用:
  - 「並びは、最近確認できたものから並べています（求人が出された日の順ではありません）。確認日が同じ求人は、題の読みの五十音順です。場所は、選んだ市区町村で絞ります。現在地は自動で取得しません。」
  - 「出典の確認日（最後に取得できた日）から7日を過ぎた求人は表示しません。出典が複数ある場合は、いちばん新しい確認日で数えます。応募は、各求人の出典のページから行ってください。」
- 件数行「浜松市の求人 N件」を追加し、行は見本の構成に変更:
  - 種別の印は「雇用」／「ボランティア（雇用ではありません）」。
  - 題は ZUKAN 内の求人詳細（`/ja/regions/.../jobs/<job_id>`）へリンク。
  - 組織名、勤務地と形態を `浜松市中央区／正社員` の形で全状態共通に表示（勤務地は市区町村＋区を連結）。
  - 出典行に、出典ごとの外部リンク（`target="_blank" rel="noopener nofollow"`）を名前つきで全件並べる。複数出典は「ほか1件」でまとめず、各リンクに「（外部のサイト、YYYY.MM.DD）」、末尾に「いちばん新しい確認日：YYYY.MM.DD」。単一出典は「（外部のサイト）｜確認日：YYYY.MM.DD」。
  - 給与・締切の出典間の食い違い表示は、安全性を残すため行内に維持。
- 並びを「最新の出典確認日の新しい順、同じ確認日は題の日本語照合順（五十音）順」に変更（`loadRegionJobList` / `loadPrefectureJobList`）。7日ルールの判定 SQL（`JOB_SOURCED`）は既存の正本どおりのまま。
- 多数状態は 8件ずつ表示し、`N件のうち、確認日の新しい8件を表示しています。`／`次の8件を見る`（`?page=2`）を追加。2ページ目以降は前ページリンクと表示範囲を出す。
- 0件状態は `湖西市では、いま確認できている求人はありません。`、`静岡県全体の求人を見る`、他の市区町村の `○○市の求人を見る` を表示。
- 一覧下部に「求人の内容についての苦情・訂正の申し出はこちら」「この求人情報について（事業者の情報）」「求人の一覧はここまで」を追加。既存の「ZUKANは職業紹介の仲介はしません」も維持。
- 広告枠は `renderJobAd` を実装: 本文色の「広告」表示、一段弱い書体（font-weight:400）の題、種別・広告主・掲載期間、広告主ページへの外部リンク、`報告・リクエスト` の照会先と「応募の窓口ではありません。応募は広告主へ直接お願いします」。広告枠内に個別の募集要項や応募フォームは置かない。実配信データがない間は `data-job-ad-slot="1" hidden` の置き場のみで、見本の架空広告は本番に出さない。

## 見送った差分・理由

- 広告の実配信・広告データの読み込み: brief どおりこの単位の外（置き場の実装まで）。実在の広告主データがないため、架空の「○○ダイニング」等は本番 HTML に書き込まず、`ads` を渡したときだけ広告契約どおりに描画する部品と置き場にした。
- 既存の絞り込み UI（検索・求人/ボランティア・分類・地区）: 見本には非表示だが、既存の一覧機能とテストを弱めないため残した。文言は「求人」に合わせた。
- 題の読みの五十音順: `ext_jobs` に読み（かな）カラムがなく、brief で許可された以上に DB スキーマ／取り込みデータモデルを変えないため、題（NFKC 正規化）の日本語照合（`Intl.Collator("ja")`）で並べた。読みデータが入る将来は読みでの照合に差し替え可能。
- 市区町村ピルの4市固定表示: 見本の例示都市ではなく、実データの同一都道府県内で有効な求人がある市区町村＋現在の市区町村を表示する。
- 見本専用の状態切替バー・「部品（申請中）」注記: 見本確認用のメタであり本番の利用者向け文言ではないため写していない。
- 新規フラグ・DB スキーマ・公開 API の変更: なし。求人一覧の内部読み取り型 `JobCard` に `sources`（出典名・URL・確認日）を追加し、一覧 URL に `page` を追加したのみ。
- 本番実データ・スマホ390px実寸の実ブラウザ確認、push・リリース: この作業はローカル作業ツリー内の実装とテストに限定し、push とリリース操作は指示されていないため未実施。

## 受け入れチェック結果（作業ディレクトリ `platform_v2/cloudflare_shadow`）

- 変更ファイル同階層・関連テスト（`npx tsx --test`）:
  - `src/externalAggregation/jobsUi.test.ts`: **34 tests / 34 pass / 0 fail**
  - 関連回帰: `src/externalAggregation/canonicalizeJobsMerge.test.ts`, `src/externalAggregation/eventV2Ui.test.ts`, `src/regionTownPage.test.ts`, `src/regionSurfaceV1.test.ts`, `src/externalAggregation/regionShelf.test.ts`, `src/externalAggregation/facilityPage.test.ts`: **64 tests / 64 pass / 0 fail**
- 型チェック:
  - `npx tsc -p tsconfig.check.json --noEmit` → 終了コード 2。既存の無関係ファイルのエラー計20行のみで、変更ファイル（`jobs.ts`, `jobsAboutPage.ts`, `regionJobsPage.ts`, `jobsUi.test.ts`, `index.ts`）のエラーは **0件**（`jobs.ts` に元からあった `frows.results` の optional エラーは同ファイル変更時に `?? []` で解消）。
- 追加した主な検証:
  - パンくず・場所から探す・説明文・件数・行構成・単一出典／複数出典の全件リンクと確認日・ボランティア表記・下部リンク・広告置き場。
  - 確認日降順＋同一確認日の五十音順、8件ページングと次ページリンク、0件状態の案内と都道府県／近隣市区町村リンク。
  - 広告枠の法的表示契約（広告表示・広告主リンク・掲載期間・照会先・応募導線なし）と未配信時の非表示。

## コミット

- 実装コミット: `d19f82bd`（`単位⑦ 求人一覧へ確定デザインを適用する`、`ai/unit7-jobs` 枝、push なし）
- この `RESULT.md` は同枝への追加コミット（push なし）
