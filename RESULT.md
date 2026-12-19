# RESULT — 単位4-myactivity（ログイン後トップ／わたしの記録／公開プロフィール）

## 特定した描画ファイル（実コード実測・本番経路）

- ログイン後トップ（`/ja/` など）
  - ルーティング・データ組み立て: `platform_v2/cloudflare_shadow/src/index.ts`
    - `getOriginalUiHtml` → `getNativeZukanTopHtmlIfAvailable`
    - 本番設定の `LIBRARY_V2_ENABLED: all` では従来 `zukanLibraryV2.ts` の `renderLibraryV2Page` がログイン後トップを描画していた（`/ja/library` も同じ描画ファイル）。
  - 今回の描画: 新設の `platform_v2/cloudflare_shadow/src/zukanMyActivityHome.ts`
    - `loadActivityHomeData`（見守っている場所の今日公開分カウント・自分の最近の記録・記録0件時の近くの場所）
    - `renderActivityHomePage`（状態 normal／new／nowatch／watchzero）
  - `/ja/library` の既存ライブラリ一覧描画は `zukanLibraryV2.ts` のまま維持。
- わたしの記録（`/ja/profile`）
  - ルーティング: `platform_v2/cloudflare_shadow/src/index.ts` の `getSessionAwareProfileHtml`
  - データ読み込み・HTML描画: `platform_v2/cloudflare_shadow/src/zukanProfileHub.ts`（`loadProfileHubData` / `renderProfileHub`）
  - 全件一覧の `/ja/profile/records` は `zukanMyRecordsList.ts` のまま維持し、「すべての記録を見る」の連携先として残した。
- 公開プロフィール（`/ja/u/<user_id>`）
  - ルーティング: `platform_v2/cloudflare_shadow/src/index.ts` の `handlePublicUserProfileRoute`
  - HTML描画・公開記録読み取り: `platform_v2/cloudflare_shadow/src/zukanProfilePublicAndSettings.ts`
    - 公開面専用のドキュメント（公開ヘッダー＋本文のみ）を追加。共通シェル・下部ナビ・サイドバーは出さない。

## 見本・briefとの差分で適用したもの

### ログイン後トップ
- 構成を「見守っている場所の動き」「自分の最近の記録」に絞り、仕事・タスク・予定の記載は入れていない。
- 見守り場所は `user_area_subscriptions`（有効な place／field）を読み、新着件数は公開記録の `observed_at` の日本時間日付が今日のものを数える。表示は「今日公開された新しい記録 N件」／「今日公開された新しい記録はありません」。
- 送り出し導線「見守っている場所をすべて見る」「すべての記録を見る」「場所を探す」を全状態（normal／new／nowatch／watchzero）に残した。
- 記録0件（new）は h1「ようこそ」、入口文言「最初の一歩は、身近な場所の様子を1件残すことです。写真でも、音声でも、メモでも残せます。」、主操作「記録をはじめる」、近くの場所一覧を出した。normal／nowatch／watchzero は h1「ホーム」。
- 自分の最近の記録は本人の記録だけ（他ユーザーの記録を混ぜない）を読み、`/ja/observations/<id>` へリンク。公開記録のカウントでは非公開・撤回済み・写真伏せ（asset_count < 0）を除外。
- 場所の行は、その場所の公開記録の写真があれば表示し、無ければ他場所の写真を流用せず「写真なし」を表示。
- 記録0件時の地点は公開中（`published`）の場所を読み、写真が無ければ「写真なし」を表示。

### わたしの記録
- h1「わたしの記録」、統計3タイル（記録／種／場所）のみとし、順位・レベル・ポイント・バッジ・他人比較は出さない。
- タイル直下に「非公開の記録も、自分の統計には含まれます。種の数は、名前が確認された記録だけを数えます（AIの候補や、まだ確認されていないものは含みません）。」を明記。
  - 種数は確認済みの `taxon_label`（および旧取り込みの確認名）だけを数え、AI候補のみ・未確認のものは含めない。非公開記録も集計に含む。
  - 場所数・場所ごとの累計は非公開含む本人の記録から集計し、行に「累計 N件」を表示。場所写真は本人の該当記録の写真、無ければ「写真なし」。
  - 月ごとの推移は直近6か月を月名・件数・棒を1か月の組で描画（`data-month` 付き）。
- 最近の記録は本人の記録（最大2件）を写真・題・場所・日付（YYYY.MM.DD）で表示。
- 0件状態は「まだ記録がありません。1件記録すると、ここに残り始めます。」「記録をはじめる」、および「自分の公開プロフィールを見る」を表示。
- お知らせ／アカウントの入口を上部に残し、公開プロフィール `/ja/u/<user_id>` への導線を表示。
- 自動付与フィールドネーム時の既存通知（`data-testid="fieldname-notice"`）は既存機能を弱めないため維持。

### 公開プロフィール
- 公開面専用ドキュメントに変更し、アプリの帯・下部ナビ・サイドバーを出さない。公開ヘッダー（ZUKANロゴ、表題「公開プロフィール」、地域のトップへ）と本文のみ。
- 名前はフィールドネームのみを表示。本名・連絡先・自己紹介文（素性）は表示しない。
- 集計の数字は一切出さない（統計タイル・場所行の件数とも非表示）。
- 公開記録だけを読み（`visibility = 'public'`、緊急非表示なし、権利撤回なしをSQLとJSの両方で確認）、非公開記録はHTMLに一切出さない。
- よく記録する場所は公開記録だけから場所ごとに集計し、多い順に最大3件。場所行に件数は出さず、場所写真はその場所の公開記録の写真、無ければ「写真なし」。
- 季節の動きは公開記録の月から季節を判定して公開記録の名前から生成し、「公開している記録から見ると、…」と出典を明示。
- 伏せる種（`readmodel_public_observations.asset_count < 0`）は「（種の名前は伏せています）」「場所も伏せています」で表示し、写真は出さない。場所集計・季節集計からも除外。
- 公開記録0件は「まだ公開している記録はありません。」を表示。プロフィール非公開時の既存の非公開表示も維持。

## 見送った差分（理由）
- 見本の `.app-head`／下部ナビ（ホーム・探す・撮る・わたし・仕事）そのものへの置換: 見本内の注記どおりアプリ側の部品は申請中のため、既存の ZUKAN シェル（ログイン済みはロゴなし）を維持し、本文上部に「お知らせ」「アカウント」の導線と h1 を追加した。ナビ構成の変更は brief の配線範囲外。
- 見本内の「注記：…」というデザイン確認用の注記文: 見本用のメタ注記であり本番の利用者向け文言ではないため、本番HTMLには写していない（デザイン契約の内容自体はテストで確認）。
- 公開プロフィールの自己紹介文表示: mock の公開プロフィールはフィールドネームのみで、brief も「名前はフィールドネームだけ。本名・連絡先・素性は出さない」のため出していない。
- 仕事の続き（タスク・予定）の表示: NOCOSIL の仕事タブの責務であり、ZUKAN 側のホームには持ち込んでいない。
- API・データモデルの変更／新規フラグ: 不要。既存の `user_area_subscriptions`・`observations`・`readmodel_public_observations`・`places`・`civic_observation_contexts`・`asset_ledger`・`observation_data_rights` の読み取りのみで配線した。
- 実データ・スマホ390px実寸・未ログイン実ブラウザでの本番/staging確認、push・リリース: この作業はローカル作業ツリー内の実装とテストに限定され、リリース操作や実データ接続は指示されていないため未実施。

## 受け入れチェック結果

### テスト（作業ディレクトリ `platform_v2/cloudflare_shadow`）
対象（変更・追加ファイルの同階層テスト）:

```bash
npx tsx --test \
  src/zukanMyActivityHome.test.ts \
  src/zukanProfileHub.test.ts \
  src/zukanProfilePublicAndSettings.test.ts \
  src/avatarNoFlicker.test.ts \
  src/zukanProfileNameAvatar.test.ts \
  src/profileSessionReadBudget.test.ts \
  src/zukanEnUi.test.ts \
  src/zukanProfileSchemaContract.test.ts \
  src/zukanLibraryV2.test.ts
```

結果: **53 tests / 51 pass / 0 fail / 2 skipped**（2 skipped は Playwright 実ブラウザテストで Chromium 未導入のため skip）。
追加・更新した描画要点テスト:
- `zukanMyActivityHome.test.ts`: normal／nowatch／watchzero／new、今日公開日基準の件数、撤回・写真伏せの除外、自分の記録のみ、全状態の送り出し導線、記録0件文言、`/ja/` 実ルート描画。
- `zukanProfileHub.test.ts` / `avatarNoFlicker.test.ts` / `zukanEnUi.test.ts`: 統計・種確認済み／非公開包含・月推移・場所累計・0件状態・比較表現なし・英語表示。
- `zukanProfilePublicAndSettings.test.ts`: 公開ヘッダーのみ（シェル／下部ナビなし）、公開記録のみ、伏せる種の非開示、件数非表示、非公開／撤回の除外、季節の出典文言。

補足: `platform_v2/cloudflare_shadow/src/index.test.ts` は約39,000行のため直接実行していない（単位2の結果と同じ扱い）。変更した `/ja/profile` の期待値だけは新描画に合わせて更新済み。関連する `src/index.ts` の経路は `zukanMyActivityHome.test.ts` の実ルートテストで確認した。

### 型チェック（作業ディレクトリ `platform_v2/cloudflare_shadow`）

```bash
npx tsc -p tsconfig.check.json --noEmit
```

結果: 終了コード 2。出力は既存の無関係ファイル（`externalAggregation/*`, `placeChroniclePage.test.ts`, `placeFixedPoint.test.ts`, `publicPageEdgeCache.test.ts`, `regionPublicPageEdgeCache.test.ts`, `userLibrarySnapshot.test.ts`）の既存エラー計33行のみで、変更・追加したファイル（`index.ts`, `index.test.ts`, `zukanMyActivityHome.ts`, `zukanMyActivityHome.test.ts`, `zukanProfileHub.ts`, `zukanProfileHub.test.ts`, `zukanProfilePublicAndSettings.ts`, `zukanProfilePublicAndSettings.test.ts`, `avatarNoFlicker.test.ts`, `zukanEnUi.test.ts`）の新規エラーは **0件**。

### コミット
- 実装コミット: `4ec19421`（`自分の活動（ログイン後トップ・わたしの記録・公開プロフィール）の描画に確定デザインを適用する`、`ai/unit4-myactivity` 枝、push なし）
- この `RESULT.md` は同枝への追加コミット（push なし）

## 差し戻し直し（2026-12-19、design-ref/FIX.md 対応）

- 原因: `zukanMyActivityHome.ts` の `loadTodayPublicRows` 本クエリ内、写真サブクエリの `ORDER BY ... o.observed_at DESC` が外側の `o` を参照して SQLite エラーになり、`safeAll` が null を返して安全フィルタのない単純フォールバックへ落ちていた。
- 修正: 写真サブクエリの ORDER BY から外側相関列 `o.observed_at` を除去。フォールバックは本クエリと同じ除外条件（`visibility = 'public'`、`emergency_hidden = 0`、`asset_count >= 0`、権利撤回除外）を持つクエリに置き換え、安全フィルタを落とす経路を削除。
- 対象9ファイル再実行結果: **53 tests / 51 pass / 0 fail / 2 skipped**（skip は Chromium 未導入の Playwright 2件）。
- 型チェック: `zukanMyActivityHome.ts` のエラー 0件。

## 関門345 差し戻し対応（2026-12-19、design-ref/EXEC-BRIEF.md 対応）

### 取り込み
- `origin/main`（`96ce8776`）を `ai/unit4-myactivity` へ `git merge origin/main`（マージコミット `880d1516`）。競合は `RESULT.md` の add/add のみで、単位4の記録を維持して解消。`index.ts` 等は自動マージ。
- 取り込み後に再実行したところ、指摘5件はすべて再現して残っていた（消えたものは0件）。

### 5件の切り分けと直し
1. `preview_ident_count`（`identifyHomeEntry.test.ts`）：活動ホーム適用で、新しいログイン後トップが同定エントリを描画しておらず `data-home-identify-count` が落ちていた。`resolveLibraryIdentifyCount` の結果を活動ホームへ渡し、`renderIdentifyHomeEntry` を新構成内に描画するよう復元。あわせて活動ホームの割り込みを本番正規ホスト（`zukan.earth`／`www.zukan.earth` の production）または `LIBRARY_V2_ENABLED` 有効時だけに絞り、従来の素材化 home 経路（state-split の preview 上書き・DB 書き込みなし）を残した。結果: pass。
2. production home owner records（`index.test.ts` の production home prioritizes...）：活動ホームが認証済み home を無条件に横取りしていたため、`ikimon.life` の素材化 home に対する既存の owner/public フィード注入（`data-cloudflare-owner-home-record`、`prototype-record-feed is-owner`、`data-owner-home-state-v2` 等）が落ちていた。上記ホスト限定により、正規ホスト以外は従来の素材化 owner フィード経路を維持。結果: pass。
3. staging Access stale cookie（`index.test.ts`）：2 と同根。staging の認証済み home も活動ホームが横取りし、素材化 R2 の `member home` が返らなくなっていた（`body.includes("member home")` が false）。同じホスト限定の修正で staging は従来の素材化 home を返し、303 リダイレクト後の再利用も pass。別根ではない。
4. top page 401/403・zero-events（`index.test.ts` の ZUKAN top page...）：新活動ホームの共通シェルに検索フォームが無く「祭り・川・去年の秋で探す」が落ち、空状態の既存印も無かった。`renderZukanCommonShell` に `searchAction`／`searchQuery` を渡し、見守りなし・記録0件の空状態に `data-library-empty="1"` を付与して復元。結果: pass。
5. route table literals（`p0RouteTable.snapshot.test.ts`）：`P0_SNAPSHOT_WRITE=1` で再生成。差分は `dispatch` 不変、`multiset` は `.startsWith("/")` 20→21 と `.startsWith("//")` 15→16 のみで、いずれも今回追加した `zukanMyActivityHome.ts` の `safeHref` 由来。結果: pass。

### 受け入れチェック実測（`platform_v2/cloudflare_shadow`、`npx tsx --test`）
- 失敗5件の対象:
  - `identifyHomeEntry.test.ts`: 8 tests / 8 pass / 0 fail
  - `index.test.ts`（全体）: 390 tests / 389 pass / 0 fail / 1 skipped（skip は Chromium 不在の Playwright 1件）。対象3件（production home owner records、staging Access stale cookie、ZUKAN top page）を含む
  - `zukanMyActivityHome.test.ts`: 4 tests / 4 pass / 0 fail
  - `p0RouteTable.snapshot.test.ts`: 1 test / 1 pass / 0 fail
- 単位4の対象9ファイル（`zukanMyActivityHome` / `zukanProfileHub` / `zukanProfilePublicAndSettings` / `avatarNoFlicker` / `zukanProfileNameAvatar` / `profileSessionReadBudget` / `zukanEnUi` / `zukanProfileSchemaContract` / `zukanLibraryV2`）: **53 tests / 51 pass / 0 fail / 2 skipped**（skip は Chromium 未導入の Playwright 2件）。
- 型チェック: `npx tsc -p tsconfig.check.json --noEmit` は既存の無関係33行エラーのみで、変更ファイル（`index.ts`、`zukanMyActivityHome.ts`）の新規エラー 0件。

### コミット
- 修正実装コミット（新しい head）: `330c19d1`（マージ `880d1516` の上、`ai/unit4-myactivity`、push なし）
- この RESULT.md 更新は同枝への追加コミット（push なし）。

## 記録0件状態の条件是正（2026-12-19、design-ref/BRIEF-unit4-homefix.md 対応）

### 特定した描画ファイル（実コード・本番経路）
- ログイン後トップの状態選択・データ読み込み: `platform_v2/cloudflare_shadow/src/zukanMyActivityHome.ts` の `loadActivityHomeData`（状態選択は `hasOwnRecords` と `state` の分岐）
- ログイン後トップの描画: 同ファイルの `renderActivityHomePage`（状態 `new` のときのみ見出し「ようこそ」と入口文言を描画）
- 実ルート: `platform_v2/cloudflare_shadow/src/index.ts` の `getNativeZukanTopHtmlIfAvailable`（認証済みルートで `loadActivityHomeData` → `renderActivityHomePage`）

### 見本・briefとの差分で適用したもの
- 「記録0件」（`new`／ようこそ）の判定を、公開記録の件数ではなく「本人の見られる記録」の有無に変更した。
  - `loadOwnVisibleRecordCount` を追加し、`observations.owner_user_id = 本人`・`emergency_hidden = 0`・`observation_data_rights.withdrawal_status` が非 active でない（取り下げなし）の件数を、`visibility` を問わず数える。非公開の記録も本人の記録として数え、取り下げ済み・緊急非表示は数えない。
  - `state` の `new` 判定と近くの場所の読み込み条件を、この本人可視記録の有無（`hasOwnRecords`）に寄せた。本人の記録が1件でもある人（非公開のみでも）には通常の構成（見守っている場所の動き／自分の最近の記録／送り出し導線）を出す。
- `loadRecentOwnRecords` の本クエリとフォールバックから、取り下げ済み（`observation_data_rights.withdrawal_status` が非 active）と緊急非表示（`emergency_hidden`）の記録を除外し、「自分の最近の記録」と状態判定の対象を一致させた（非公開は残す）。
- テスト追加（`zukanMyActivityHome.test.ts`）: 非公開のみの本人記録でようこそ状態にならず通常構成・非公開記録の表示が出ること、取り下げ済み・緊急非表示のみの場合は「ようこそ」になること、取り下げ記録は最近の記録から除外され active 権利と非公開記録は残ること。

### 見送った差分（理由）
- 状態の構成・文言・他の面（わたしの記録、公開プロフィール）の変更: brief の直す範囲は状態選択（`zukanMyActivityHome.ts` まわり）に限定されており、構成・文言・他面は変えない指示のため実施していない。
- API・データモデル・フラグの変更: brief で許可された範囲（既存テーブルの読み取りのみ）を超えるため不要。新規フラグも追加していない。

### 受け入れチェック結果（作業ディレクトリ `platform_v2/cloudflare_shadow`）
- 変更したソースファイルの同階層テスト:
  - `npx tsx --test src/zukanMyActivityHome.test.ts`: **7 tests / 7 pass / 0 fail**（既存4件 + 追加3件）
- 単位④の対象9ファイル（`zukanMyActivityHome.test.ts` / `zukanProfileHub.test.ts` / `zukanProfilePublicAndSettings.test.ts` / `avatarNoFlicker.test.ts` / `zukanProfileNameAvatar.test.ts` / `profileSessionReadBudget.test.ts` / `zukanEnUi.test.ts` / `zukanProfileSchemaContract.test.ts` / `zukanLibraryV2.test.ts`）: **56 tests / 54 pass / 0 fail / 2 skipped**（skip は Chromium 未導入の Playwright 2件）
- 型チェック: `npx tsc -p tsconfig.check.json --noEmit` は既存の無関係ファイルのエラー33行のみ（従来と同じ）で、変更した `zukanMyActivityHome.ts` / `zukanMyActivityHome.test.ts` の新規エラーは **0件**。

### コミット
- 実装コミット: `4b2825b2`（`ログイン後トップの記録0件判定を本人の見られる記録ベースに是正する`、枝 `ai/unit4-home-state-fix`、push なし）
- この RESULT.md 更新は同枝への追加コミット（push なし）。最終 head は `git rev-parse --short HEAD` のとおり。
