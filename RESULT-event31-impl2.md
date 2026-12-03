# RESULT: 行事ページ #31 件2 実装の引き継ぎ

- 対象: `BRIEF-event31-impl2.md`、`RESULT-event31-backend.md` の件2のみ。
- 作業場所: 指定worktree、ブランチ `ain/event31-checkin`。
- 着手時HEAD / origin/main: `01c63c88f32622f952f8d99915a905ffcf0b2093`。既存の未コミット実装を保持して補完した。以下の変更はすべて未コミットであり、PR・push・デプロイ済みではない。

## 変更

- 事前参加は `registered` / 当日未チェックインとし、実際の `checked_in_at` がある場合だけチェックイン状態を維持。行事ページの判定も日時の有無に統一。
- 追加のみのOBS_DB移行 `0108_event_walkin_checkin.sql`、独立フラグ、Env型、フラグ台帳を保持。移行の実適用とフラグ有効化は行っていない。
- 受付窓を共通化し、当日チェックイン、同端末再発行、参加コード引き取り、主催者・管理者の受付停止を有効なWorker入口へ接続。
- 会員はコードなし。ゲストはイベント別Cookieと8文字参加コードを発行し、保存はダイジェストのみ。Cookie再訪は冪等、再発行は最大2回、旧コードは失効。
- 発行側20/50/300件と引き取り失敗側5/10・10/20件の制限を実装。引き取りは統一エラーとし、コード消費・参加行の統合・該当行事内ライブ記録等の移管を1つのD1バッチに変更。途中失敗はまとめてロールバック。
- ライブラリは `checked_in_at IS NOT NULL` の参加だけを取り込み、写真0件でも私的な単独訪問を合成。JST日付と場所で既存訪問へ統合し、行事リンクをその行事のpreviewへ修正。
- 画面差し替え・コード入力画面（推奨分割3）、DB適用、staging/productionの操作は対象外として実施していない。

## 検証

標準 `npm test` はtsxの一時ソケット作成が `listen EPERM` で拒否された。Node 24の型除去と一時的な拡張子解決フックを使い、テストファイルを直接実行して以下を確認した。フックは `/tmp/event31-resolve.mjs` のみで、リポジトリのテスト設定は変更していない。

- `eventWalkinCheckin.test.ts`: 11件合格。窓の境界、ハッシュ、冪等、競合再発行、先着引き取り・再利用不可、失敗カウンタ、発行上限、停止権限、途中失敗時ロールバック、JST訪問統合、Worker経由API結合を含む。
- `zukanEventConfirmAndJoined.test.ts`: 3件合格。
- `zukanEventsV2.test.ts`: 8件合格。
- `zukanLibraryV2.test.ts`: 13件合格、2件失敗。2件ともChromium起動時の `setsockopt: Operation not permitted` / SIGTRAP。着手時HEADを `/tmp/event31-baseline` に展開した比較でも、同名の2件が同じ理由で失敗し、13件合格だった。
- `git diff --check`: 合格。
- 着手時の型チェックで検出した `undefined` / `null` 不整合1件は修正。最終型チェックは完走を確認できず中断したため、型エラー0件とは判定していない。
- 全体テストのmain比較は未完了。新規失敗0の全体判定はしていない。
- ブラウザーの実描画・スクリーンショット確認は実行環境制約で未完了。staging/productionの利用者Journeyとruntime read-backは未実施。

ログ: `/tmp/event31-walkin-routes.log`、`/tmp/event31-confirm-final.log`、`/tmp/event31-events-native.log`、`/tmp/event31-library-native.log`、`/tmp/event31-baseline-library.log`、`/tmp/event31-types-final.log`。

## 停止理由と次の操作

節目で `git add` / `git commit` を実行したが、Git管理領域が指定worktreeの外にあり、サンドボックスにより次のエラーで拒否された。

```
fatal: Unable to create '/home/nexus/zukan-factory/ikimon-platform/.git/worktrees/ev31b-wt/index.lock': Read-only file system
```

このセッションは権限昇格不可であり、Git管理領域を書き換える代替経路は使用していない。コミットが作成できないためpushも行っていない。本結果ファイルを含む全差分を指定worktreeに残した。

次の操作は、同じworktreeのGit管理領域に通常の書込権限を持つ環境で、最終型チェック、対象テスト、全体テストと着手時mainの失敗集合比較を完了し、差分と本結果をコミットして `ain/event31-checkin` をpushすること。完了条件を満たすまではcompletedへ変更しない。

## 回収完了（ズカン・バックエンド、2026-12-03）

上記の「次の操作」を通常のシェルで実施した。

- 現行 main（2c7a1a40まで）を取り込み済み（衝突なし）。
- テストファイルの型エラー2件（fake SQL の戻り値の型）をキャストで修正。最終型チェック0エラーを確認。
- 経路表スナップショットは新規経路の追加に合わせて再生成した。
- 対象テスト（eventWalkinCheckin＋zukanEventConfirmAndJoined＋経路表）15/15。
- 全体テスト 2,448件で失敗1件：地域名ラベルのテスト（v1 observation upsert coarsens tiny municipalities…）。この枝の変更範囲外で、単体では枝・main の両方で合格する。原因は #2539 と同族で、保存経路の Nominatim 実通信への依存（住所風ラベルを却下した後に座標から地名を引く経路があり、応答の有無で結果が変わる）。製品側の扱いは別途フロントの判断へ上げる。

RUNWATCH_RESULT: completed
