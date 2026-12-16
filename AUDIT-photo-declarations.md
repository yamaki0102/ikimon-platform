# 監査結果: photo-declarations（写真申告・未着検出）

- 対象コミット: `946ffc2c`（写真の申告の受け口と未着検出（移行0141））
- 対象:
  - `platform_v2/cloudflare_shadow/src/photoDeclarations.ts`
  - `platform_v2/cloudflare_shadow/src/index.ts`（ルート登録）
  - `platform_v2/cloudflare_shadow/migrations/observations/0141_observation_photo_declarations.sql`
  - `platform_v2/cloudflare_shadow/src/photoDeclarations.test.ts`
- 確認した既存テスト: `npx tsx --test src/photoDeclarations.test.ts` → 6件すべて成功

## 総評

主要な認可順序（同一オリジン → セッション → 所有者確認 → 入力検証 → 書き込み）は守られており、他人の記録・不存在・未ログインは 404 で統一されています。SQL はすべてバインド済みで、観測ID経由のSQL注入はありません。一方で、**他機能フォールバックの非決定性**、**所有者確認と書き込みの間のTOCTOU/孤児行**、**空配列による申告消去の統制上の含意**、**URLデコード例外の500化**は修正または仕様確認が必要です。

## 検出事項（重大度別）

### 中-1. `loadPhotoArrival` の idempotency フォールバックが非決定的で利用者・状態を絞っていない

- 箇所: `photoDeclarations.ts:98-103`
- 内容: `SELECT source_payload FROM observation_write_idempotency WHERE visit_id = ? LIMIT 1` は
  - `user_id` を絞っていない
  - `write_status = 'succeeded'` を絞っていない
  - `ORDER BY` がない
- 問題:
  - `observation_write_idempotency.visit_id` は一意制約ではなく（`0051_observation_write_idempotency.sql` は非一意インデックスのみ）、同じ記録を別の `client_submission_id` で更新すると同一 `visit_id` の行が複数できます。その場合どの行を拾うか不定で、古い/別の申告セットや `in_progress` 行の空申告を返し得ます。
  - 観測所有者との突合がないため、記録削除後のID再利用や移行データの衝突時には他人の `source_payload` を申告として読む可能性があります。
  - `.catch(() => null)` がDBエラー（テーブル未適用・一時障害）まで「申告なし」に変換するため、未着を黙って0件にします。専用テーブル側のクエリはエラーをそのまま送出しており、挙動も非対称です。
- 推奨: `observations` と結合して所有者を限定する、`write_status='succeeded'` を条件化する、`ORDER BY updated_at DESC, created_at DESC` を付ける、または `visit_id` の一意性/正規化を別途定める。`.catch` はログを残すか、少なくとも設定不備と一時障害を区別する。

### 中-2. 所有者確認と UPSERT の間の TOCTOU、および記録削除・所有権変更後の残存申告

- 箇所: `photoDeclarations.ts:53-58`（SELECT）と `79-86`（UPSERT）、`90-111`（読み出し）
- 内容: `observations` の所有者確認と `observation_photo_declarations` への書き込みは単一の条件付き文/トランザクションではなく、確認後にレコードが削除されたり所有者が変わっても UPSERT が成功します。また、テーブルに外部キー・カスケードはなく、`loadPhotoArrival` は `observation_photo_declarations` の行を現在の `observations.owner_user_id` と照合せずに優先使用します。
- 問題:
  - 記録削除後に申告行が残り、同じ `observation_id` が再作成された場合、新しい所有者に旧所有者の申告内容（SHA-256の集合）が引き継がれ、`missing` 計算が誤ります。
  - 実際の所有権移行経路は限定的（upsert は既存所有者不一致を拒否）ですが、削除→再作成、管理/移行処理、並行リクエストに対して保護がありません。
  - 観測削除・ステージングのクリーンアップ処理（例: `index.ts:37358-37400` の feedback-loop cleanup、`index.ts:37690-37715` の renri fixture cleanup）に `observation_photo_declarations` の削除が含まれておらず、孤児行が残ります。
- 推奨: 書き込みを `INSERT ... SELECT ... FROM observations WHERE observation_id = ? AND owner_user_id = ? ON CONFLICT ...` のように所有者条件付きで原子的に行うか、削除/所有権変更側で申告行を削除・整合させる。`loadPhotoArrival` でも現在の所有者と申告行の `owner_user_id` を突合する。

### 中-3. 空配列の申告が「未着検出の消去」と「作成時申告へのフォールバック停止」を同時に起こす

- 箇所: `photoDeclarations.ts:65-87, 95-103`、テスト `photoDeclarations.test.ts:144-147, 235-240`
- 内容: `client_photo_sha256s: []` は 200 で受理され、専用テーブルに空配列行を作ります。`loadPhotoArrival` は行の存在だけで専用テーブルを優先するため、以後 `observation_write_idempotency.source_payload` の作成時申告には戻らず、`declared=[]`, `missing=[]` になります。
- 是非:
  - 契約の「REPLACE意味論（完全な申告セット）」からは、写真0枚という完全集合として自然であり、既存テストも明確にこの挙動を期待しています。
  - しかし「未着検出」の統制上は、所有者（または乗っ取られたセッション）が空配列を1回送るだけで、本来未着だった写真の検出を消去できます。作成時申告に存在したハッシュを空配列で上書きできる点は、契約で明示的に許容されているか確認が必要です。
- 推奨: 仕様として「空配列は正当な写真0枚の申告」と確定するか、作成時申告に非空がある場合の空配列を拒否/警告する、あるいは申告履歴を残して監査可能にする。少なくともこの含意を契約文書に明記する。

### 低-1. URLデコード失敗で 500、`%2F` などのデコード後スラッシュがIDに混入する

- 箇所: `index.ts:6845-6848`（`decodeURIComponent(photoDeclarationsMatch[1])`）
- 内容: パターン一致後に例外処理なしで `decodeURIComponent` しています。`/api/v1/observations/%/photo-declarations` や不正なUTF-8パーセント列では `URIError` が発生し、worker の外側 catch（`index.ts:7167-7180` 付近）で 500 `internal_error` になります。契約上の 400/404 ではなく、到達不能な異常系です。
- また `%2F` をデコードするとIDに `/` が含まれ、ルートの `[^/]+` 制約をデコード後に破ります。SQLはバインド済みなので注入にはなりませんが、不正IDとして早期に 404/400 にすべきです。
- 推奨: 安全なデコードヘルパーで `try/catch` し、復号後の値に `/`, `\`, 制御文字、空文字等を許可しない。他の観測ルートも同様のパターンですが、少なくとも本ルートでは 500 を避ける。

### 低-2. 「同一オリジン必須」が Origin 欠落リクエストを許可している

- 箇所: `photoDeclarations.ts:47`、`core/http.ts:3-26`
- 内容: `assertSameOriginRequest(request)` は `requireOrigin = false` のため、`Origin` ヘッダも `Sec-Fetch-Site` ヘッダもない POST を受理します。`Sec-Fetch-Site: none` も許可しています。
- 影響: ブラウザの通常のクロスサイト送信は Origin が付くため主要なCSRF経路は塞がれていますが、契約文言「同一オリジン必須」を厳密に解釈すると、ヘッダ欠落を同一オリジンとみなすのは不一致です。`Origin` 必須運用にするなら `requireOrigin = true` を検討する（既存の他ルートとの整合次第）。

### 低-3. リクエストサイズ上限がなく、100件上限は重複除外前に判定される

- 箇所: `photoDeclarations.ts:59-78`
- 内容:
  - `request.json()` の前に Content-Length / ストリームサイズの上限がない。認証済み所有者に限られるが、巨大なJSON配列を一括パースしてから 400 にするため、メモリ・CPU消費を誘発できる。
  - `rawDeclared.length > 100` を重複除外前に判定しているため、100件の一意ハッシュ＋重複1件（計101要素）は `declared=100` に収まるのに 400 になります。「最大100件」が入力要素数か一意件数かの解釈依存。既存テストは101件すべて一意のケースのみ。
- 推奨: 本文サイズ上限（例: 数KB〜数十KB）を設ける。100件上限の定義を明確化し、必要なら重複除外後に判定する。

### 低-4. `updated_at` の時刻形式が他の観測テーブルと不統一で、同時更新の衝突制御もない

- 箇所: `photoDeclarations.ts:79-86`、`0141_observation_photo_declarations.sql:5`
- 内容: `updated_at` に Worker の `new Date().toISOString()`（`YYYY-MM-DDTHH:mm:ss.sssZ`）を保存していますが、同DBの他テーブルは `CURRENT_TIMESTAMP`（`YYYY-MM-DD HH:MM:SS`）を多用しています。文字列比較・監査集計・保持期限判定で形式差により誤判定し得ます。Worker時刻依存でもあります。
- 同時2リクエストの REPLACE は単一 UPSERT 文のため混合状態にはならず、最後の書き込みが完全集合として残ります（原子性は問題なし）。ただし楽観ロック/バージョンがないため、古いリクエストが後着すると古い集合で上書きされ、先のレスポンス `{declared:n}` は実状態と食い違います。`updated_at` も後着順を保証しません。
- 推奨: 他テーブルと同じ `CURRENT_TIMESTAMP` に揃えるか、ISO形式を使うならプロジェクト規約として明示。必要なら `updated_at` 比較やリビジョンで stale write を検出する。

### 低-5. `loadPhotoArrival` の保存値・到着値の正規化と例外処理が弱い

- 箇所: `photoDeclarations.ts:96, 102, 104-109`
- 内容:
  - 専用テーブル行が存在すれば `sha256s_json` が壊れたJSON/非配列/NULL でも `declared=[]` として扱われ、フォールバックしません（`parseJson` は失敗を null にし、`uniqueStrings` は空配列を返す）。`sha256s_json` は NOT NULL ですが破損・移行データに対しては暗黙に未着0件になります。
  - フォールバック側の `client_photo_sha256s` は正規表現・64桁hex検証を通さないため、移行データに大文字・短い文字列・ゴミ文字列があればそのまま `declared`/`missing` に出ます。
  - `asset_ledger` は `sha256 IS NOT NULL` のみで、`processing_state`（`replaced` 等）や `uploaded_at`、所有者、現在の添付状態を見ていません。契約の「到着 = asset_ledger の sha256」には一致しますが、差し替え・削除済みの旧アセット行が残る場合、現存しない写真を「到着済み」と判定し得ます。大文字hexの到着値も小文字申告と一致しません。
  - 出力順は `arrived` のみソート済みで、`declared`/`missing` は入力順のまま。契約で順序が未定義なら問題ありませんが、呼び出し側の差分比較では順序依存に注意。
- 推奨: 保存値・フォールバック値にも `^[0-9a-f]{64}$` の検証と小文字正規化を適用。破損行の扱いをログまたはフォールバックに。`arrived` に含める `asset_ledger` の状態条件を契約側で確定する。

## 必須確認項目への回答

### 1. 実効経路の追跡

- `index.ts:6845-6848` で `POST` かつ `^/api/v1/observations/([^/]+)/photo-declarations$` の場合のみ `handlePhotoDeclarationsRequest` に到達します。直前の `photos/upload`（`index.ts:6840-6843`）とは正規表現が重ならず、他の先行する `/api/v1/observations/...` ルートもメソッドまたはサフィックスが異なるため、この経路に吸われる問題はありません。
- ハンドラ内の順序は「同一オリジン確認（`photoDeclarations.ts:47`）→ セッション確認・banned（49-52）→ 観測所有者確認（53-58）→ JSON/配列/各要素検証（59-78）→ UPSERT（79-86）→ 応答（87）」。**認可前の書き込みはありません**。
- worker 全体の journey read-only ガード（`index.ts:3465-3478`）もルートより前に走るため、読み取り専用セッションの書き込みは追加で遮断されます。
- 唯一の到達性問題は不正パーセントエンコーディング時の 500（低-1）です。

### 2. 敵対確認

| ケース | 結果 | 評価 |
|---|---|---|
| 他人の記録への申告 | 所有者SELECTで不一致 → 404、書き込みなし | 適合 |
| 未ログイン / banned | 404 | 契約どおり（存在を漏らさない） |
| 記録なし | 404 | 適合 |
| 別オリジン（Origin/evil） | 403 `same_origin_required`、書き込みなし | 適合。ただしOrigin欠落は許可（低-2） |
| 所有者変更直後 | 所有者確認と書き込みが非原子的。削除→再作成・移行時は旧申告が残存し得る | 中-2 |
| 空配列での申告消去 | 200で保存され、以降フォールバックも停止 | 契約上は自然だが統制上は要確認（中-3） |
| 重複 | 重複除外され `declared` は一意件数。100件上限は除外前判定 | 概ね適合（低-3） |
| 大文字hex / 65桁 / 63桁 / 非文字列 | 400 | 適合 |
| JSONでないbody | 400 `invalid_json` | 適合 |
| 100件超 | 400 | 適合（重複込みの境界は低-3） |
| observation_id の URL デコード経由 | SQLバインドで注入なし。不正 `%` は500、`%2F` は復号後スラッシュ | 低-1 |
| asset_ledger の sha256 NULL | `IS NOT NULL` で除外され、missing計算で未到着扱い | 適合。ただし空文字・状態・大文字は低-5 |
| idempotency フォールバックの他人参照 | `user_id` 条件なし、`visit_id` 非一意、順序なし | 中-1 |

### 3. 契約不一致・レース・時刻/型

- 応答 `{ok, observationId, declared}`、200、`cache-control: no-store` は契約どおり。`declared` は重複除外後の件数です。
- 404 の統一（他人・不存在・未ログイン）は満たしています。クロスオリジンは認可より前に 403 を返すため、未ログインのクロスオリジンは 404 ではなく 403 になります（契約の「未ログイン404」との組み合わせでは意図的な順序と解釈可能）。
- REPLACE は単一文 UPSERT で原子的。同時2リクエストで部分混合は起きませんが、last-write-wins で応答と最終状態がずれ得る点、時刻形式の不統一（低-4）は上記のとおりです。
- `owner_user_id` は申告テーブルに保存されていますが、書き込み時のセッション userId をそのまま入れており、読み出し側では利用されていません（中-2 の整合性に直結）。

## テストの不足

既存6テストは通過しますが、以下が未検証です。

- 不正パーセントエンコーディングの observation ID、`%2F` を含むID
- `Origin` / `Sec-Fetch-Site` なしのPOSTの扱い
- 空配列によるフォールバック抑止と、作成時申告がある場合の消去是非（現状は成功を期待するテストのみ）
- 101要素中に重複を含むケース
- 同一 `visit_id` に複数の idempotency 行がある場合、`in_progress` 行がある場合、別ユーザーの行が混在する場合
- `sha256s_json` の破損・NULL・非配列、フォールバック側の不正な文字列・大文字hex
- `asset_ledger` の `processing_state='replaced'`、NULL以外の空文字、大文字sha256
- 所有者確認後の記録削除/再作成、同時REPLACE時の最終状態
- 記録削除・ステージング cleanup 後の申告行の残存
