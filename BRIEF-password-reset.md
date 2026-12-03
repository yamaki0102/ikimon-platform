# BRIEF: パスワード再設定の経路（#35、締め出し欠陥の修正）

## 目的
製品に存在しないパスワード再設定（依頼→メールリンク→再設定）を、既存の認証構造の上に作る。CTO 決定（2026-12-03）：実装してよい。上のレーン。セッション失効は「失効させる」で確定。移行は追加のみ。メール送信バインディングの適用は別段（CTO 確認後）なので、本実装では送信部をバインディング不在でも壊れない形にし、機能フラグ OFF で出す。

## 現行の認証（実測済み）
- auth_users テーブル（CORE_DB、移行 core/0003）に email と password_hash（bcrypt）。照合は index.ts の verifyPassword（bcrypt.compare、$2y→$2b 正規化あり）。
- 登録は registerWithPasswordNative（index.ts）、ログインは POST /api/v1/auth/login。セッションは既存の compatible session の仕組み（readCompatibleSession 等）。
- 再設定に関する語はコード全体に存在しない。

## 作るもの
### 移行（追加のみ）
- migrations/core/0031_password_reset_tokens.sql：新テーブル password_reset_tokens（token_id、user_id、token_hash、expires_at、used_at、created_at、request_source_hash）。トークン本体は保存しない。

### モジュール
- 新規 src/passwordReset.ts ＋ src/passwordReset.test.ts。index.ts には経路の登録だけを足す（既存の auth 経路の並びに倣う）。route-table スナップショットは再生成する。

### 経路
1. POST /api/v1/auth/password-reset/request { email }
   - 応答はアカウントの有無・成否によらず一様（同じステータス・同じ形）。存在漏れを作らない。
   - 制限：メールアドレス単位と送信元単位の回数制限（既存のカウンタ方式に倣う）。上限超過時も一様な応答を維持する。
   - トークン：32バイト以上の乱数、リンクは /ja/auth/password-reset?token=<token> の形（画面はフロント側が別途作る。本 brief の範囲は API とメールまで）。
   - 保存は token のハッシュのみ。有効期限60分。同じ利用者の古い未使用トークンは新しい依頼で無効化する。
   - 送信：sendPasswordResetEmail(env, to, url) をモジュール内に置く。env.USER_MAIL（send_email バインディング想定）があれば biosecurity／アラート側の送信の組み立て方に倣って送る。無ければ送らずに終わる（機能フラグ OFF の間は本番で依頼自体を受けないので、無言の不達にはならない）。**既存の ALERT_EMAIL の経路には一切触れない。**
2. POST /api/v1/auth/password-reset/complete { token, newPassword }
   - トークンのハッシュ照合、期限切れ・使用済み・不存在は全部同じエラーで拒否する。
   - 新パスワードの規則は登録時と同一の検証を再利用する。
   - 成功時：password_hash を bcrypt で書き換え（登録と同じ書き方）、トークンを使用済みにし、**その利用者の既存セッションを全て失効させる**（既存のセッション保存の仕組みを使い、方法は実コードで確認して RESULT に書く）。
3. 機能フラグ PASSWORD_RESET_ENABLED を src/flags/ の既存方式で追加し、既定 OFF。依頼・完了の両経路はフラグ OFF で 404。

### メール文面
- 件名と本文は日本語で短く、具体的に。再設定リンク、有効期限60分、心当たりがなければ無視してよい旨だけを書く。標語や説明調のつなぎ文を入れない。

## テスト（固定すること）
- 依頼：存在しないメールでも一様な応答／制限超過でも一様／トークンはハッシュのみ保存／古いトークンの無効化。
- 完了：正常系でログインできること（新しいパスワードで verifyPassword が通る）／期限切れ・使用済み・別トークンの再利用は全部同じ拒否／完了後に旧セッションが使えないこと。
- フラグ OFF で両経路 404。
- 対象テスト全緑、tsc 0、全体テストの失敗集合が基点 main と同一。

## 範囲外
- 送信バインディング（USER_MAIL）の wrangler 設定と Cloudflare 側の送信設定は入れない。core/env.ts への型追加（USER_MAIL?: unknown 相当、既存バインディングの型の倣い）だけ行う。
- 画面（ログイン画面のリンク、依頼画面、再設定画面）はフロント側の担当。API の形は上記の通りで固定し、RESULT に契約として明記する。

## 完了条件
- コードに説明コメントを書かない。
- RESULT-password-reset.md を枝のルートに書き、最後に RUNWATCH_RESULT: completed の行を入れる。commit と push まで行う（マイルストーンごとに push）。
- 対象範囲を超える変更が要る場合は止めて RESULT に理由を書く。
