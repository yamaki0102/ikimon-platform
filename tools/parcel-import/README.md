# 地番図（登記所備付地図データ）取り込みスクリプト

法務省「登記所備付地図データ」（G空間情報センター経由）の地図 XML / ZIP から、
PLACE_DB 投入用の SQL（`parcels` / `parcel_cells` / `sources`）と取り込みレポートを生成する。
**本スクリプトは本番 DB への接続・投入を行わない**（生成のみ）。

## 依存

- `python3`（3.10 以上を想定）
- `pyproj`（JGD2011 平面直角座標系 → WGS84 の変換に使用）

```bash
python3 -m pip install pyproj
```

pyproj が標準の python3 から見えない環境では `PYTHONPATH` で所在を指定する。

```bash
PYTHONPATH=/path/to/pylibs python3 tools/parcel-import/import_parcels.py --help
```

## 使い方

### 入力の置き方

`--input` には次のいずれかを指定できる。

- G空間情報センターから取得した **ZIP ファイル**（地区別 ZIP / 市区町村一括 ZIP のどちらでも可。
  一括 ZIP の中に地区 ZIP が入っている入れ子構造も再帰的に処理する）
- 展開済みの **XML / ZIP が入ったフォルダ**（配下を再帰的に走査）
- **単体の地図 XML ファイル**

例: `fixtures/` に検証用のサンプル地区 22137-0804-102（公共座標8系）の XML と、
任意座標系の 103 地区 ZIP を置いている。

```bash
# 単体 XML
python3 tools/parcel-import/import_parcels.py \
  --input tools/parcel-import/fixtures/22137-0804-102.xml \
  --city-codes 22137-22139 \
  --source-version moj-2026-hamamatsu-v1 \
  --fetched-at 2026-04-15 \
  --output-dir parcel-import-out

# G空間の ZIP（地区別でも一括でも）
python3 tools/parcel-import/import_parcels.py \
  --input /path/to/22137-0804-2026.zip \
  --city-codes 22137-22139 \
  --source-version moj-2026-hamamatsu-v1 \
  --fetched-at 2026-04-15 \
  --output-dir parcel-import-out
```

### 引数

| 引数 | 必須 | 説明 |
|---|---|---|
| `--input`, `-i` | ○ | 入力 ZIP / XML / フォルダ |
| `--city-codes`, `--city-code-range` | ○ | 対象市区町村コード。`22137-22139` / `22137,22138,22139` / `22137` 形式 |
| `--source-version` | ○ | `sources.source_version`。例: `moj-2026-hamamatsu-v1` |
| `--fetched-at`, `--fetched` | ○ | 取得日。例: `2026-04-15` |
| `--output-dir`, `-o` | | 出力先（既定: `./parcel-import-out`） |
| `--provider` | | `sources.provider`（既定は 2025 年版の文面を踏襲） |
| `--dataset` | | `sources.dataset`（既定は 2025 年版の文面を踏襲） |
| `--license-note` | | `sources.license_note`（既定は 2025 年版の文面を踏襲） |
| `--attribution-text` | | `sources.attribution_text`（既定は 2025 年版の文面を踏襲） |

実行すると標準出力に件数サマリとスキップ理由、出力先を表示する。

```text
imported parcels=41 cells=49 files=1/1 skipped=0 excluded_outside=7
output: parcel-import-out
```

### テスト

```bash
cd tools/parcel-import
python3 test_import_parcels.py
```

`fixtures/prod-102.json` を本番スナップショットの検証用フィクスチャとして、
受け入れ条件 5 項目（筆数・pid・属性、parcel_cells、座標の系統差、リング点順序、
地区外除外と任意座標系スキップ）を検証する。全 5 テストが合格すれば `OK`。

## 出力

`--output-dir` に次の 4 ファイルを生成する。

| ファイル | 内容 |
|---|---|
| `parcels.sql` | `INSERT OR REPLACE INTO parcels (...) VALUES (...);` を 1 行 1 件で出力（`pid, city_code, oaza, chome, koaza, chiban, min_lng, min_lat, max_lng, max_lat, rings, source_version`） |
| `parcel_cells.sql` | 対象 pid ごとの `DELETE FROM parcel_cells WHERE pid IN (...);`（500 件ずつ）の後に `INSERT INTO parcel_cells (cell, pid) VALUES (...);` を出力。同じ地区を再投入しても旧セルが残らない |
| `sources.sql` | `sources` の 1 行を `INSERT OR REPLACE` で出力（`source_version, provider, dataset, license_note, attribution_text, fetched_at, row_count, max_lat_span, max_lng_span`） |
| `report.json` | ファイル別・市区町村別の筆数／除外数／取込数／セル数、スキップしたファイルと理由、全体の bbox |

`report.json` の主な項目:

- `files[]`: 入力ファイルごとの `city_code` / `municipality` / `page` / `crs` / `hude_total` /
  `excluded_outside` / `target_hudes` / `imported_parcels` / `parcel_cells` / `status` / `reason`
- `skipped_files[]`: 取り込まなかったファイル（任意座標系、対象市区町村外など）と理由
- `municipalities{}`: 市区町村別の集計
- `totals`: `files_scanned` / `files_imported` / `files_skipped` / `hude_total` /
  `excluded_outside` / `target_hudes` / `imported_parcels` / `parcel_cells`
- `bbox`: 取り込んだ筆全体の `min_lng` / `min_lat` / `max_lng` / `max_lat`

## 本番投入の手順（概要）

1. G空間情報センターから対象年のデータセットを取得し、ZIP のまま（または展開して）用意する。
2. 上記コマンドで `--output-dir` に SQL と `report.json` を生成する。
3. `report.json` の `totals` / `skipped_files` / `excluded_outside` を確認し、想定件数どおりか
   （対象市区町村外・任意座標系のスキップ理由を含む）を検証する。
4. 本番 PLACE_DB（Cloudflare D1 `place_data`）へ、バックアップ／読み戻し確認のうえ
   `parcels.sql` → `parcel_cells.sql` → `sources.sql` の順で投入する（トランザクション内で実行し、
   投入後に件数と `lookupParcel` のセル検索を確認する）。
   - `parcels.sql` は `pid` 単位の `INSERT OR REPLACE`
   - `parcel_cells.sql` は対象 `pid` の旧セルを削除してから再登録
   - `sources.sql` は `source_version` 単位の `INSERT OR REPLACE`

> このリポジトリ内のスクリプト・テストは本番 DB への接続や投入を一切行わない。
> 投入作業は運用手順側で行う。

## 形式の要点

- **pid の付け方**: `{市区町村コード}-{地区番号}-{筆id}`。
  例: `22137-102-H000000001` = 市区町村コード `22137`、地区番号 `102`（ファイル名の第3要素）、
  XML の筆 `id`（`H` + 9 桁連番）。地区番号はファイル／ZIP エントリ名の第3要素から取る。
- **属性**: `oaza` = 大字名、`chome` = 丁目名、`koaza` = 小字名、`chiban` = 地番
  （前後空白を除去し、無い要素は空文字）。`city_code` は XML ヘッダの市区町村コード
  （無ければファイル名先頭 5 桁）を使う。
- **公共座標のみ対象**: XML ヘッダの座標系が `公共座標N系`（N=1..19）のファイルだけを取り込む。
  N 系は JGD2011 平面直角座標系 EPSG `6668+N`（8 系 = EPSG:6676）に対応する。
  `任意座標系` など公共座標系以外はスキップし、`report.json` の `skipped_files` に理由を残す
  （例: 地区 103 は `任意座標系` のためスキップ）。
- **地区外の除外**: 地番が `地区外` で始まる筆は取り込まず `excluded_outside` に数える。
  サンプル地区 102 では 48 筆中 7 筆を除外して 41 筆を取り込む。
- **座標変換**: `pyproj` の `Transformer` で EPSG:6676（JGD2011 平面直角 8 系）→ EPSG:4326 に
  `always_xy=True` で変換する。XML の `X` が北方向（緯度側）、`Y` が東方向（経度側）で、
  経度・緯度とも小数 6 桁に丸める。`rings` は `[[[[lng, lat], ...]]]` の
  JSON MultiPolygon（外環・内環を含む）で保存する。
- **2025 年版本番座標との系統差**: 2025 年版の本番 `rings` は、現行の pyproj 変換値から
  緯度約 **-2.89m**（本番が南）／経度約 **-0.15m**（本番が西）系統的にずれている。
  そのため本スクリプトが出す変換値は、2025 年版本番比で
  **緯度 +2.89m／経度 +0.15m を中心に ±1m 以内**の差になる（系統差の確認）。
  `parcels.rings` / `bbox` は pyproj 変換値をそのまま保存する。
- **parcel_cells のグリッド**: `PARCEL_CELL_DEG = 0.002` 度。
  `cell = trunc(lng / 0.002) * 100000 + trunc(lat / 0.002)`（読み側
  `platform_v2/cloudflare_shadow/src/parcelLookup.ts` の `cellOf` と同じ式）で、
  筆の bbox と交わる全セルを登録する。セルは保存する bbox（pyproj 変換値）から
  計算する。2025 年版本番の `parcel_cells` は当時の座標（系統差ぶん南にずれた
  状態）から作られているため、グリッド境界を跨ぐ筆ではセルが数件食い違うことが
  ある（サンプル地区 102 では差は境界跨ぎの筆に限られる）。
- **sources の既定文面**: `provider` / `dataset` / `license_note` / `attribution_text` は
  2025 年版（`moj-2025-hamamatsu-v1`）の文面を踏襲した既定値を持ち、引数で上書きできる。
  `row_count` は取り込んだ筆数、`max_lat_span` / `max_lng_span` は筆ごとの bbox の
  最大緯度幅／最大経度幅（小数 6 桁丸め）を出力する。
