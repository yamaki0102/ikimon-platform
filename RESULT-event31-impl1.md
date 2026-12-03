# RESULT: 行事ページ #31 件1（主催者の出し分け）

状態: failed（Git 管理領域の書き込み権限がなく、commit / push を完了できない）

## 範囲・引き継ぎ

- ブリーフ: `~/zukan-factory/BRIEF-event31-impl1.md`
- 設計正本: `~/zukan-factory/RESULT-event31-backend.md` の件1。
- 作業枝: `ain/event31-hosts`。着手時 HEAD / origin/main は `01c63c88f32622f952f8d99915a905ffcf0b2093`。
- 既存の未コミット作業6ファイルを保持して継続。フロント差し替え・件2・デプロイには着手していない。

## 実装

- CORE_DB 移行0030: 公開設定、資格、資格監査の3表。OBS_DB 移行0107: 本人承諾つき行事ホスト表のみ。移行ファイルは設計SQLと正規化後のスキーマが一致。実DBへの適用なし。
- 本人の公開設定GET/POST、資格登録/PATCH、管理者レビューPOST、ホスト追加/本人承諾POST、host_idベースの公開アバターGETをWorkerに接続。
- `loadEventPublicHosts`: 主催名義と人物を分離。承諾・BAN・公開設定・個別資格設定・確認状態・期限を確認し、条件未達では非表示。表示名はフィールドネーム。プロフィールリンクは設計どおり公開設定済みの人だけ。
- 設定保存時にbioをCORE_DB.user_profiles.profile_bioへも同期。内部user_idを表示名の代替にしない。
- 継続時に修正: 移行検査が監査アクション文字列の'delete'をSQL文と誤認する問題、空の資格期限のfail-closed、更新APIのOrigin必須化。
- 管理者レビューと本人編集の競合時は409とし、変更後の資格名を古い確認でverifiedにしない。レビュー更新成功時だけ監査行を追加し、監査失敗時は更新もロールバック。

## 検証

- 対象テスト18件: 全件成功。コマンド（cloudflare_shadow内）:
  `node --import tsx --test --test-isolation=none --test-reporter=tap src/eventHostProfiles.test.ts`
- 3公開フラグ全組み合わせ×資格個別設定×4確認状態×6期限条件、未承諾・辞退・BAN・欠損・DB障害、名称変更による未確認化、監査、レビュー競合、監査失敗時のロールバック、公開アバター、bio同期を検査。
- 設計SQL照合: インメモリSQLiteのsqlite_masterを比較して一致。実DBへの適用なし。
- `git diff --check`: 成功。
- 着手時の未コミット実装に対する `npm run check`: 終了コード0。最終変更後の型チェックは開始したが、完了未確認。最終差分の型エラー0件を保証しない。
- origin/mainの着手時SHAを `/tmp/event31-main-baseline` に展開し、同じ依存と条件でWorker全体テストを開始。通常起動はtsxのIPCソケット制限に遭遇したため、Node直接起動とisolation=noneも使用。全体テストは完了未確認であり、失敗集合一致・新規失敗0は未確定。
- ローカル検証のみ。staging / production / 実アカウントJourneyは未検証。

## ブロッカー・次の操作

`git add` が次のエラーで停止したため、節目コミットも結果ファイルのcommit / pushも未完了:

```
fatal: Unable to create '/home/nexus/zukan-factory/ikimon-platform/.git/worktrees/ev31a-wt/index.lock': Read-only file system
```

このworktreeの `.git` は許可された書き込み範囲外の管理領域を参照する。権限制限を回避せず、すべての作業を未コミットのまま保持した。pushは実行していない。

次の操作: Git管理領域に通常の書き込み権限がある実行環境で、この差分をそのまま引き継ぎ、最終型チェックとmainとの全体失敗集合比較を完了し、件1のみをコミットする。結果を更新して結果ファイルもコミットし、`ain/event31-hosts` をpushする。件2やフロントへ範囲を広げない。

## 回収完了（ズカン・バックエンド、2026-12-03）

上記の「次の操作」を通常のシェルで実施した。

- 現行 main（62a366a6 → 2c7a1a40）を取り込み済み（衝突なし）。
- 経路表スナップショットは新規経路の追加に合わせて再生成した。
- 対象テスト（eventHostProfiles＋経路表）19/19、型チェック0エラー。
- 全体テスト 2,454件で失敗は既知の1件のみ（記録詳細テストの Nominatim 実通信依存。main 側の問題で、修正は PR #2539 として出荷済み＝main 2c7a1a40）。この枝由来の新規失敗は0。

RUNWATCH_RESULT: completed
