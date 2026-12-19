# RESULT — 単位6-participation（行事・募集詳細）

## 特定した描画ファイル（実コード実測・本番経路）

- 対象の面: 自前の行事詳細（`/ja/events/<id>/preview`、`/ja/events/<id>/details`）
- ルーティング: `platform_v2/cloudflare_shadow/src/index.ts`
  - `/events/:id/preview`（5512行付近）: `handleEventsV2Detail` を直接呼ぶ。
  - `/events/:id/details`（6031〜6036行付近）: `EVENTS_V2_ENABLED` 有効時は `handleEventsV2Detail`、無効時のみ旧 `handleEventDetailsRoute`。
  - `platform_v2/cloudflare_shadow/wrangler.jsonc:348` の `ZUKAN_FEATURE_ROLLOUTS` で `EVENTS_V2_ENABLED` は `state: "all"`。したがって本番の実経路は `handleEventsV2Detail`。
  - `/events/:id/(day|album|take)` もフラグ有効時は同じ `handleEventsV2Detail` を使う（5526行付近。当日・アルバム・図鑑側の既存機能は維持）。
- 描画本体: `platform_v2/cloudflare_shadow/src/zukanEventsV2.ts`
  - `handleEventsV2Detail`（890行付近）: 状態判定・事実行・記録・申し込み・案内のHTML。
  - `V2_CSS`（同ファイル）: 確定見本の `ev-facts` / `ev-row` / `ev-closed` / `ev-mark` / `zk-*` 部品と `--ev-danger` トークン。
  - 共通シェルは `renderZukanCommonShell`（`zukanLibraryAndProfile.ts`）を既存どおり使用。
  - ヘルパー: `resolveEventDisplayState` / `parseDeadlineValue` / `detailWhenLabel` / `placeRecordsLink`。
- 対象外（brief の配線どおり）:
  - 外部集約行事の詳細 `platform_v2/cloudflare_shadow/src/externalAggregation/eventDetailPage.ts` は触っていない。
  - 旧フォールバック `zukanEventsNearbyAndDetails.ts` の `handleEventDetailsRoute` も触っていない（本番はフラグallで上記V2経路）。

## 見本・briefとの差分のうち適用したもの

- 情報構造を確定見本へ寄せた: パンくず、タグ「行事」、大見出し、状態の帯、事実行、内容、申し込み、当日の記録、閉じ文「この行事の案内はここまで」。
- 状態の導出（追加のみ・既存互換。API・DBマイグレーション・新規フラグなし。既存 `config_json` の読み取りのみ）:
  - 募集中・終了: 既存の `eventTiming` の今後／当日／過去から導出。
  - 定員到達: `public_page.capacity` または `capacity` と参加人数（party_size、主催・取消除外）から導出を追加。
  - 締切後: `applicationDeadline` / `deadline` / `deadline_at` 等の追加項目を読み、期限超過で導出。
  - 中止・延期: 既存の `cancelled` 系（`cancelled` / `status: "cancelled"` 等）に加え、`postponed` 系の追加項目と状態を追加。いずれも `config_json` 直下・`detail` / `info` / `participation` / `public_page` の既存探索と同じ形で読める。
- 状態の印: 中止・延期とも同じ `.ev-mark` 部品・同じ `var(--ev-danger)`（本番トークン `--ev-danger:#a32920` を `V2_CSS` に定義）で日時行の先頭に表示。延期は元日時を `<s>` で打ち消し「新しい日時は未定」を併記。
- 事実行の並びを状態で統一:
  - 募集中／定員到達／締切後: 日時・申し込み締切・場所・集合・雨天時・対象・定員・主催・費用・持ち物・出典（存在する項目のみ）。
  - 中止／延期: 日時・場所・集合・主催・出典。
  - 終了: 日時・場所・主催・出典（終了した行事に集合行は出さない）。
- お知らせの主語: 延期の帯を「新しい日時は、決まり次第、主催から連絡があります。」に統一。雨天時は設定文言をそのまま表示（見本データでも主催が連絡する文面）。
- 申し込めない状態（中止・延期・定員到達・締切後）すべてに、静かな導線「<場所>の記録を見る」（モックでは「連理の木の下での記録を見る」、`/ja/places/<id>`）を統一配置し、申し込みボタン（`data-event-cta="join"` / 外部申し込み / `/confirm` リンク）を出さない。
- 終了状態の「当日の記録」は行事当日のライブ記録（`observation_event_live_events`）だけを別枠で表示し、場所側の既存記録を流用しない。記録0件は「当日の記録はありません。」＋場所の記録への静かな導線。
- 外部リンク: 申し込み先URLが設定されている場合は `target="_blank" rel="noopener noreferrer"` の外部ボタンにし、「（外部サイト）」を明示（英語圏は `(external site)`）。URL未設定時は既存の内部 `/confirm` 参加導線を維持。
- 既存機能は維持: 当日の集合・チェックイン・ウォークイン・みんなの記録、前回アルバム、野帳、あなたの記録、次の行事、主催者プロフィール、図鑑に載せる、共有、参加人数の注記、多言語（ja/en/es/pt-br）。
- 描画変更に合わせて既存テストの期待値を実態へ更新し、7状態（募集中・終了・終了記録なし・中止・定員到達・締切後・延期）の新テストを追加した。

## 見送った差分（理由）

- 見本内の「部品（申請中）」「注記：…」のようなデザイン確認用メタ注記: 見本専用の注記であり本番の利用者向け文言ではないため、本番HTMLには写していない（契約内容はテストで確認）。
- 見本の共通ヘッダー／フッターそのものの置換: ZUKAN の既存共通シェル（`renderZukanCommonShell`）を維持した。本文の情報構造と文言を適用する範囲に限定。
- 本番実データ・スマホ390px実寸の実ブラウザ確認、デプロイ: この作業はローカル作業ツリー内の実装・テストに限定され、push／リリースは指示されていないため未実施。CSSでは <960px を1カラム、`ev-facts` の値を折り返し、長い申し込みボタンを折り返し可能にして横溢れを避ける実装にしている。
- 旧フォールバック経路（`zukanEventsNearbyAndDetails.ts`）と外部集約イベント詳細（`externalAggregation/eventDetailPage.ts`）の見本適用: 本番は `EVENTS_V2_ENABLED: all` で V2 経路が使われ、brief の配線も「自前の行事だけ（外部の行事は対象外）」のため対象外。
- API・DBスキーマ・新規フラグの変更: 不要。既存 `config_json` の追加入力を読むだけで済ませ、既存の導出・状態と互換を保った。

## 受け入れチェック結果

### テスト（作業ディレクトリ `platform_v2/cloudflare_shadow`）

対象（変更ソースの同階層テスト＋依存テスト）:

```bash
npx tsx --test \
  src/zukanEventsV2.test.ts \
  src/zukanEventSchemaContract.test.ts \
  src/fieldNotebookPages.test.ts
```

結果: **42 tests / 42 pass / 0 fail / 0 skip**。
追加で `src/zukanEventConfirmAndJoined.test.ts` も含めた実行: **57 tests / 57 pass / 0 fail / 0 skip**。

追加した主なテスト（`src/zukanEventsV2.test.ts`）:
- 募集中の事実行順・定員表記・外部リンクの「（外部サイト）」・閉じ文・主催の連絡主語。
- 定員到達の導出・申し込み導線非表示・記録への静かな導線。
- 締切後の状態・申し込み非表示・静かな導線。
- 中止／延期の同一 `.ev-mark` 部品と `--ev-danger` トークン、事実行順、申し込み非表示、静かな導線。
- 終了の当日の記録（集合行なし）と終了・記録なし（空文言＋静かな導線）。
- 全非募集中状態の申し込みCTA非表示と多言語ラベルの日本語漏れなし・スクリプト構文。

### 型チェック（作業ディレクトリ `platform_v2/cloudflare_shadow`）

```bash
npx tsc -p tsconfig.check.json --noEmit
```

結果: 終了コード 2。出力は既存の無関係ファイル（`externalAggregation/*`, `placeChroniclePage.test.ts`, `placeFixedPoint.test.ts`, `publicPageEdgeCache.test.ts`, `regionPublicPageEdgeCache.test.ts`, `userLibrarySnapshot.test.ts`）の既存エラー33行のみで、変更ファイル（`zukanEventsV2.ts`, `zukanEventsV2.test.ts`, `zukanEventSchemaContract.test.ts`）の新規エラーは **0件**。

### コミット

- 実装コミット: `1a2b02e7`（`単位⑥「参加」（行事詳細）の描画に確定デザインを適用する`、`ai/unit6-participation` 枝、push なし）
- この `RESULT.md` は同枝への追加コミット（push なし）
