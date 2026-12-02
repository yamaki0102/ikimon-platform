# RESULT stage2-ui（記録ページ 読みパネルの画面接続）

枝 `ai/record-stage2-ui`。変更は `platform_v2/cloudflare_shadow/src/observationFirstRecordDetailHtml.ts`（と同名 test）のみ。サーバー側は未変更。

## 経路の実コード確認（handleRecordProposalRoute / submitReadingProposal / readReadingHistory）
- POST `/api/v1/records/:id/reading-proposals`：same-origin 必須、body `{requestId, op, itemId|observationId|add, name|valueCode, targetRevisionId}`。op = propose/agree/object/set/remove/revert。応答 `{ok, current:{state,...}}`、制限時 429 `{messageJa}`。
- GET `/api/v1/records/:id/reading-history`：items[].revisions[]（誰が・いつ・何を・戻し先・無効・mine）と current。

## 接続した操作（すべて受け口あり）
1. 提案する：他人（要ログイン・提案受付ON）が名前を `op:propose, observationId, name` で送信。送信後に履歴を再取得し状態を表示。
2. 賛成／異議：他人の提案行に `op:agree(itemId,name|valueCode)`／`op:object(itemId)`。応答の状態（確定／提案中／AIの読み）をその場で表示。
3. 本人の戻す：本人のみ、他人の提案行に `op:revert, targetRevisionId`。履歴に「戻した」が残る。
4. 履歴：読みの詳細を開くと GET で取得し、全 revision を一覧（無効・戻された印つき）。
5. 制限時：429 の `messageJa`（「少し時間をおいてからもう一度どうぞ」）をそのまま表示。画面側に同文は持たない。

## 裏側不足
- 履歴・提案応答の `current` は organism（名前）の現在値の名前を返さない（state のみ）。このため記録ページ上部の「現在の読み」の名前をその場で書き換える画面は作っていない（パネル内の状態表示と履歴は即時更新、ページ上部の名前はリロードで反映）。サーバー変更が必要。
- 自由な一般コメント、場所・特徴（feature/place）の新規提案UIは未作成（名前提案のみ。名前は経路仕様どおり自由入力で、選択式の語彙は organism には経路側に無い）。

## 新しく作った文言
読みの提案と履歴／名前の提案／提案する／賛成／異議／戻す／名前（見出し）／見つけたもの／場所の読み／あなた／記録した人／利用者／本人が決定／外した／戻した／（無効）／（戻されました）／まだ提案はありません／名前を入力してください／送っています…／提案を送りました／賛成しました／異議を付けました／戻しました／（いまの状態：…）／ログインすると提案できます／うまくいきませんでした。もう一度お試しください／履歴を読み込めませんでした

## 検証
- `tsx --test`（cloudflare_shadow で observationFirstRecordDetailHtml.test.ts + recordProposals.test.ts）：108 pass / 0 fail（新規テスト1件含む）。
- `npm --prefix platform_v2 run typecheck`：exit 0。
- 未実施：実ブラウザでの操作・撮影、staging/本番確認。

RUNWATCH_RESULT: completed
