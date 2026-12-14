# 自然観察とテクノロジー

[AI候補](/learn/terms/ai-candidate)、[環境DNA](/learn/terms/environmental-dna)、[分類名](/learn/terms/taxonomy-name)データベース、衛星データ、音声検出は、自然観察を大きく変えます。ただし、テクノロジーは、自然を自動で決める道具ではありません。人が確認できる記録を増やし、見落としを減らすための補助線です。

## 生物AIの難しさ

生物のAI判定は、一般的な画像認識より難しい領域です。似た種が多く、幼虫、卵、抜け殻、食痕、鳴き声のように状態もさまざまです。さらに、地域や季節で候補が変わり、珍しい種ほど学習データが少なくなります。

AI が候補を出しても、それをそのまま正解として蓄積すると、誤同定が次の学習データに混ざります。ZUKAN では、[AI候補](/learn/terms/ai-candidate)、人の[同定](/learn/terms/identification)、反対意見、専門レビューを分けて残します。

## 高品質データセット

良い[データセット](/learn/terms/dataset)には、きれいな写真だけでなく、場所、時期、状態、証拠メディア、同定者、確認履歴が必要です。種名だけを集めるのではなく、なぜその名前と言えるのかが残っていることが重要です。

日本には、地域ごとに自然を見ている人、写真を丁寧に撮る人、学校や企業の敷地を継続的に見られる人がいます。この分散した観察力を、信頼できる形で束ねることに価値があります。

## GBIFと分類名

世界中の生物多様性データは、[GBIF](/learn/terms/gbif) などの基盤を通じて共有されています。外部利用では、[分類名](/learn/terms/taxonomy-name)、日付、場所、ライセンス、証拠、データ形式が重要になります。[Darwin Core](/learn/terms/darwin-core) や [DwC-A](/learn/terms/dwca) は、そのための標準的な考え方です。

ZUKAN が研究利用を語るときは、内部の見た目ではなく、外部で再利用できる形に整えられるかを見ます。

## 環境DNAと音声

[環境DNA](/learn/terms/environmental-dna) は、水、土、空気などに残る生物由来の DNA を使って、そこにいた可能性のある生きものを調べる技術です。音声検出は、鳥や虫などの鳴き声を記録候補にできます。

どちらも強力ですが、単独で万能ではありません。採取方法、時刻、場所、汚染リスク、モデルの確信度、人の確認を合わせて扱う必要があります。

## 音声処理の流れ

ZUKAN の音声は、写真の付属物ではなく、独立した証拠として扱います。ライブガイドでは音声を初期 OFF にし、ユーザーが ON にした場合だけ、2 秒前後の自然音候補を送ります。人声らしい音は端末側とサーバー側の判定で保存しない方針です。

保存された音は、まず `audio_segments` に時刻、場所、長さ、音の特徴量と一緒に入ります。AI や外部ワーカーが候補を返すと `audio_detections` に入り、似た音は `sound_bundles` や `sound_clusters` にまとまります。研究や公開に使う前には `audio_review_queue` で代表音、確信度、モデル情報、レビュー状態を分けて確認します。

BirdNET-Go などの定点音響データは、raw 音声をそのまま抱え込むのではなく、`passive_audio_ingest_events` にイベントとして取り込みます。ここでは観測手法、sampling effort、端末配置、モデル、閾値、公開範囲を分けて残すため、BioMonWeek が扱うような継続モニタリングや研究利用の文脈に接続しやすくなります。

## ZUKANでの使い方

AI は候補提示、追加で見るべき特徴、次の観察の提案に使います。環境データや音声は、写真だけでは残らない文脈を補うために使います。最終的な研究利用や企業レポートでは、Evidence Tier とレビュー状態を確認します。

## 根拠と注意

- GBIF は occurrence data の品質要件として、分類名、場所、日付、データ形式、重複や座標の確認を重視しています。
- iNaturalist などの市民科学データも、品質グレードや公開条件によって研究利用の扱いが変わります。
- eDNA は非侵襲で有用な手法ですが、広域運用のベストプラクティスは発展途上です。

参考: [GBIF occurrence data quality](https://www.gbif.org/en/data-quality-requirements-occurrences), [GBIF Darwin Core](https://docs.gbif.org/course-data-use/en/darwin-core.html), [IUCN eDNA issues brief](https://iucn.org/sites/default/files/2024-05/iucn-issues-brief-edna-final-may-2024_0.pdf)

## ZUKANで見る

- [探す](/search/explore): 場所や種の名前から探せます
- [一面](/): その日の記録と場所が出ています
