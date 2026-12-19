# RESULT — unit5region（地域トップ）※判定側サルベージ記録

## 経緯（実測）
- 実装ラン（impl-unit5region、run_id r1797687676-01ef、2,168秒）は opencode の API 接続リセット（unit5region-run.log 末尾「Cannot connect to API: ECONNRESET … EXIT:1」）で終了し、RESULT.md の書き換えとコミットに至らなかった。ローカル側ラッパーも結果ファイルを書く前に消滅（pid_missing 検知、unit5region-result.md は存在しない）。
- 作業ツリー wt-unit5region（枝 ai/unit5-region、基点 7a910a9e＝#3005）には未コミットの実装差分が残っていた：townEdition.ts／townEdition.test.ts／regionSurfaceV1.ts／regionSurfaceV1.test.ts の4ファイル（+615/-201）。

## 判定側の実物検証（委任先の自己評価は根拠にしていない）
- 対象テスト7ファイルを判定側で再実行：**77 tests / 77 pass / 0 fail**（townEdition／regionSurfaceV1／regionCounts／regionIndexV1／speciesSurfaceV1／inlineScriptSyntax／zukanEnInvasiveRegion）。
- 閉じ文言「今日の紙面はここまで」が townEdition.ts にあることを確認。
- 型チェックは実行ログ上で変更ファイル分の出力なし（grep 結果空）まで確認。判定側の tsc 再実行は未実施。

## サルベージ
- 検証済みの未コミット差分を判定側がそのままコミットした（audit-fix4b の前例と同じ扱い）。実装内容の書き換えはしていない。
- 残段：PR 作成（未統合PR 2本上限のため単位④のPR作成後は上限到達、統合待ち）→出荷→本番確認（浜松市の実データ・記録多/少/ゼロ・390px/PC幅）で本番受け入れ判定を行う。現時点の判定は「実装差分は検証済み・本番受け入れは未判定」。
