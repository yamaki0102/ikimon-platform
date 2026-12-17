#!/usr/bin/env python3
"""import_parcels.py の受け入れテスト.

サンプル地区 22137-0804-102 の XML を取り込み、
fixtures/prod-102.json（本番 2025 年版スナップショットの検証用フィクスチャ）と突合する。

実行:
    python3 test_import_parcels.py
（pyproj が標準の python3 から見えない場合は PYTHONPATH で指定する）
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

BASE_DIR = Path(__file__).resolve().parent
IMPORTER = BASE_DIR / "import_parcels.py"
FIXTURES = BASE_DIR / "fixtures"
XML_102 = FIXTURES / "22137-0804-102.xml"
ZIP_103 = FIXTURES / "22137-0804-103.zip"
SNAPSHOT = FIXTURES / "prod-102.json"

CITY_CODES = "22137-22139"
SOURCE_VERSION_102 = "moj-2026-hamamatsu-v1"
SOURCE_VERSION_103 = "moj-2026-hamamatsu-v1"
FETCHED_AT = "2026-04-15"

# 2025 年版本番座標との系統差（要件: 緯度 +2.89m / 経度 +0.15m を中心に ±1m）
EXPECTED_LAT_DIFF_M = 2.89
EXPECTED_LON_DIFF_M = 0.15
TOLERANCE_M = 1.0
M_PER_DEG_LAT = 111320.0

SCHEMA = """
CREATE TABLE parcels (
    pid TEXT PRIMARY KEY,
    city_code TEXT,
    oaza TEXT,
    chome TEXT,
    koaza TEXT,
    chiban TEXT,
    min_lng REAL,
    min_lat REAL,
    max_lng REAL,
    max_lat REAL,
    rings TEXT,
    source_version TEXT
);
CREATE TABLE parcel_cells (
    cell INTEGER,
    pid TEXT,
    PRIMARY KEY (cell, pid)
) WITHOUT ROWID;
CREATE TABLE sources (
    source_version TEXT PRIMARY KEY,
    provider TEXT,
    dataset TEXT,
    license_note TEXT,
    attribution_text TEXT,
    fetched_at TEXT,
    row_count INTEGER,
    max_lat_span REAL,
    max_lng_span REAL
);
"""


def run_importer(input_path: Path, output_dir: Path, source_version: str) -> dict:
    """import_parcels.py をサブプロセスで実行し report.json を返す."""
    cmd = [
        sys.executable,
        str(IMPORTER),
        "--input",
        str(input_path),
        "--city-codes",
        CITY_CODES,
        "--source-version",
        source_version,
        "--fetched-at",
        FETCHED_AT,
        "--output-dir",
        str(output_dir),
    ]
    proc = subprocess.run(
        cmd,
        cwd=str(BASE_DIR),
        env=os.environ.copy(),
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise AssertionError(
            "import_parcels.py failed\n"
            f"cmd: {' '.join(cmd)}\n"
            f"stdout:\n{proc.stdout}\n"
            f"stderr:\n{proc.stderr}"
        )
    report_path = output_dir / "report.json"
    if not report_path.exists():
        raise AssertionError(f"report.json がありません: {report_path}")
    return json.loads(report_path.read_text(encoding="utf-8"))


def load_sql_into_sqlite(output_dir: Path) -> sqlite3.Connection:
    """生成 SQL を本番と同じスキーマの SQLite に投入して検証に使う."""
    conn = sqlite3.connect(":memory:")
    conn.executescript(SCHEMA)
    for name in ("parcels.sql", "parcel_cells.sql", "sources.sql"):
        path = output_dir / name
        if not path.exists():
            raise AssertionError(f"{name} がありません: {path}")
        conn.executescript(path.read_text(encoding="utf-8"))
    return conn


def flatten_points(rings) -> list[list[float]]:
    """MultiPolygon の点列を [polygon, ring, point] の順で一次元化する."""
    return [pt for poly in rings for ring in poly for pt in ring]


class ImportParcelsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory(prefix="parcel-import-test-")
        tmp = Path(cls._tmp.name)
        cls.out_102 = tmp / "out-102"
        cls.out_103 = tmp / "out-103"

        cls.report_102 = run_importer(XML_102, cls.out_102, SOURCE_VERSION_102)
        cls.report_103 = run_importer(ZIP_103, cls.out_103, SOURCE_VERSION_103)

        cls.snapshot = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
        cls.snapshot_parcels = {p["pid"]: p for p in cls.snapshot["parcels"]}
        cls.snapshot_cells = {
            (c["cell"], c["pid"]) for c in cls.snapshot["parcel_cells"]
        }

        cls.conn_102 = load_sql_into_sqlite(cls.out_102)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.conn_102.close()
        cls._tmp.cleanup()

    # 1. 筆数=41、pid と属性が prod-102.json と全件一致
    def test_01_parcel_count_pid_and_attributes_match_snapshot(self) -> None:
        self.assertEqual(len(self.snapshot_parcels), 41)
        rows = self.conn_102.execute(
            "SELECT pid, city_code, oaza, chome, koaza, chiban FROM parcels"
        ).fetchall()
        self.assertEqual(len(rows), 41)

        by_pid = {
            row[0]: {
                "city_code": row[1],
                "oaza": row[2],
                "chome": row[3],
                "koaza": row[4],
                "chiban": row[5],
            }
            for row in rows
        }
        self.assertEqual(set(by_pid), set(self.snapshot_parcels))

        for pid, expected in self.snapshot_parcels.items():
            actual = by_pid[pid]
            for attr in ("city_code", "oaza", "chome", "koaza", "chiban"):
                self.assertEqual(
                    actual[attr],
                    expected[attr],
                    f"{pid} の {attr} が本番スナップショットと一致しません",
                )

    # 2. parcel_cells は「保存する bbox と交わる全セル」と一致する（自己整合）。
    #    本番スナップショット（2025年版、座標が緯度約2.89m南にずれた状態で
    #    セル化されている）とは、グリッド境界を跨ぐ筆だけ差が出るのが正しい。
    def test_02_parcel_cells_match_own_bbox(self) -> None:
        import math as _math
        expected = set()
        for pid, min_lng, min_lat, max_lng, max_lat in self.conn_102.execute(
            "SELECT pid, min_lng, min_lat, max_lng, max_lat FROM parcels"
        ).fetchall():
            for lx in range(
                _math.trunc(min_lng / 0.002), _math.trunc(max_lng / 0.002) + 1
            ):
                for ly in range(
                    _math.trunc(min_lat / 0.002), _math.trunc(max_lat / 0.002) + 1
                ):
                    expected.add((lx * 100000 + ly, pid))
        db_cells = set(
            self.conn_102.execute("SELECT cell, pid FROM parcel_cells").fetchall()
        )
        self.assertEqual(db_cells, expected)
        # 本番との差は境界跨ぎの筆に限られる（差集合が小さいことだけ確認する）
        self.assertLessEqual(len(db_cells ^ self.snapshot_cells), 8)

    # 3. 座標の差が本番比で緯度 +2.89m / 経度 +0.15m を中心に ±1m 以内
    def test_03_coordinate_offset_within_one_meter_of_systematic_shift(self) -> None:
        rows = {
            row[0]: row[1]
            for row in self.conn_102.execute("SELECT pid, rings FROM parcels")
        }
        self.assertEqual(set(rows), set(self.snapshot_parcels))

        point_count = 0
        for pid, expected in self.snapshot_parcels.items():
            actual_rings = json.loads(rows[pid])
            expected_rings = expected["rings"]
            actual_pts = flatten_points(actual_rings)
            expected_pts = flatten_points(expected_rings)
            self.assertEqual(
                len(actual_pts),
                len(expected_pts),
                f"{pid} の点数が本番スナップショットと一致しません",
            )

            for (a_lon, a_lat), (e_lon, e_lat) in zip(actual_pts, expected_pts):
                lat_diff_m = (a_lat - e_lat) * M_PER_DEG_LAT
                lon_diff_m = (
                    (a_lon - e_lon)
                    * M_PER_DEG_LAT
                    * math.cos(math.radians(e_lat))
                )
                self.assertLessEqual(
                    abs(lat_diff_m - EXPECTED_LAT_DIFF_M),
                    TOLERANCE_M,
                    f"{pid}: 緯度差 {lat_diff_m:.3f}m が "
                    f"{EXPECTED_LAT_DIFF_M}m ±{TOLERANCE_M}m の外です",
                )
                self.assertLessEqual(
                    abs(lon_diff_m - EXPECTED_LON_DIFF_M),
                    TOLERANCE_M,
                    f"{pid}: 経度差 {lon_diff_m:.3f}m が "
                    f"{EXPECTED_LON_DIFF_M}m ±{TOLERANCE_M}m の外です",
                )
                point_count += 1

        self.assertGreater(point_count, 0)

    # 4. リングの点順序が本番と対応する（系統差を除いた最近傍対応で順序が保たれる）
    def test_04_ring_point_order_matches_snapshot(self) -> None:
        rows = {
            row[0]: row[1]
            for row in self.conn_102.execute("SELECT pid, rings FROM parcels")
        }
        ring_count = 0
        for pid, expected in self.snapshot_parcels.items():
            actual = json.loads(rows[pid])
            expected_rings = expected["rings"]
            self.assertEqual(len(actual), len(expected_rings), pid)
            for a_poly, e_poly in zip(actual, expected_rings):
                self.assertEqual(len(a_poly), len(e_poly), pid)
                for a_ring, e_ring in zip(a_poly, e_poly):
                    ring_count += 1
                    self.assertEqual(len(a_ring), len(e_ring), pid)
                    # リングは閉じている（末尾点 = 先頭点）
                    self.assertEqual(a_ring[0], a_ring[-1], pid)
                    self.assertEqual(e_ring[0], e_ring[-1], pid)

                    # 系統差（一様な平行移動）を除去してから最近傍点へ対応づける。
                    a_n = len(a_ring)
                    shift_lon = sum(p[0] for p in a_ring) / a_n - sum(
                        p[0] for p in e_ring
                    ) / a_n
                    shift_lat = sum(p[1] for p in a_ring) / a_n - sum(
                        p[1] for p in e_ring
                    ) / a_n

                    mapped: list[int] = []
                    for e_lon, e_lat in e_ring:
                        t_lon = e_lon + shift_lon
                        t_lat = e_lat + shift_lat
                        cos_lat = math.cos(math.radians(t_lat))
                        best_idx = 0
                        best_d2 = None
                        for i, (a_lon, a_lat) in enumerate(a_ring):
                            d_lon_m = (a_lon - t_lon) * M_PER_DEG_LAT * cos_lat
                            d_lat_m = (a_lat - t_lat) * M_PER_DEG_LAT
                            d2 = d_lon_m * d_lon_m + d_lat_m * d_lat_m
                            if best_d2 is None or d2 < best_d2:
                                best_d2 = d2
                                best_idx = i
                        mapped.append(best_idx)

                    # 閉じたリングの頂点数（末尾の重複点を除く）
                    n_vertices = a_n - 1
                    self.assertEqual(
                        len(set(mapped)),
                        n_vertices,
                        f"{pid}: 最近傍対応が単射ではありません: {mapped}",
                    )
                    # 末尾の閉じ点は先頭点に対応する
                    self.assertEqual(mapped[-1], mapped[0], pid)
                    # 頂点部分は巡回順（+1）を保つ
                    vertex_map = mapped[:-1]
                    self.assertTrue(all(0 <= i < n_vertices for i in vertex_map))
                    for k in range(n_vertices):
                        self.assertEqual(
                            vertex_map[(k + 1) % n_vertices],
                            (vertex_map[k] + 1) % n_vertices,
                            f"{pid}: 点順序が本番と対応しません: {vertex_map}",
                        )
        self.assertEqual(ring_count, 41)

    # 5. 地区外の除外（48筆→41筆）と任意座標系ファイル（103）のスキップ
    def test_05_outside_excluded_and_arbitrary_crs_skipped(self) -> None:
        totals = self.report_102["totals"]
        self.assertEqual(totals["hude_total"], 48)
        self.assertEqual(totals["excluded_outside"], 7)
        self.assertEqual(totals["target_hudes"], 41)
        self.assertEqual(totals["imported_parcels"], 41)
        self.assertGreaterEqual(totals["parcel_cells"], 45)
        self.assertEqual(totals["files_imported"], 1)
        self.assertEqual(self.report_102["excluded_outside"], 7)

        outside_count = self.conn_102.execute(
            "SELECT COUNT(*) FROM parcels WHERE chiban LIKE '地区外%'"
        ).fetchone()[0]
        self.assertEqual(outside_count, 0)

        totals_103 = self.report_103["totals"]
        self.assertEqual(totals_103["files_scanned"], 1)
        self.assertEqual(totals_103["files_skipped"], 1)
        self.assertEqual(totals_103["files_imported"], 0)
        self.assertEqual(totals_103["imported_parcels"], 0)
        self.assertEqual(totals_103["parcel_cells"], 0)
        self.assertEqual(len(self.report_103["skipped_files"]), 1)
        skipped = self.report_103["skipped_files"][0]
        self.assertEqual(skipped["file"], "22137-0804-103.xml")
        self.assertEqual(skipped["page"], "103")
        self.assertEqual(skipped["crs"], "任意座標系")
        self.assertIn("任意座標系", skipped["reason"])
        self.assertIn("公共座標系ではない", skipped["reason"])

        parcels_sql = (self.out_103 / "parcels.sql").read_text(encoding="utf-8")
        cells_sql = (self.out_103 / "parcel_cells.sql").read_text(encoding="utf-8")
        self.assertNotIn("INSERT", parcels_sql)
        self.assertNotIn("INSERT", cells_sql)


if __name__ == "__main__":
    unittest.main(verbosity=2)
