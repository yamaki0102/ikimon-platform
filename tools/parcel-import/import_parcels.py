#!/usr/bin/env python3
"""法務省 登記所備付地図データ（地図XML）から PLACE_DB 投入用の SQL を生成する.

入力:
  - G空間情報センターから取得した ZIP（地区別 ZIP / 市区町村一括 ZIP のどちらでも）
  - 展開済みの地図XMLが入ったフォルダ
  - 単体の地図XMLファイル

出力 (--output-dir, 既定は ./parcel-import-out):
  - parcels.sql         INSERT OR REPLACE INTO parcels ... (1行1件)
  - parcel_cells.sql    DELETE FROM parcel_cells WHERE pid IN (...) の後に INSERT
  - sources.sql         INSERT OR REPLACE INTO sources ... (1行)
  - report.json         ファイル別・市区町村別の件数、スキップ理由、除外件数、全体 bbox

本番 DB への接続や投入は行わない。
"""

from __future__ import annotations

import argparse
from array import array
import io
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile

try:
    from pyproj import Transformer
except ImportError:  # pragma: no cover - documented dependency
    sys.stderr.write(
        "pyproj が必要です。README.md の依存関係を参照してください。\n"
    )
    raise

NS_M = "{http://www.moj.go.jp/MINJI/tizuxml}"
NS_Z = "{http://www.moj.go.jp/MINJI/tizuzumen}"

PARCEL_CELL_DEG = 0.002
COORD_DECIMALS = 6
DELETE_BATCH_SIZE = 500

# 2025年版の本番座標は pyproj (EPSG:6676 → EPSG:4326) の変換値から
# 緯度 -2.89m / 経度 -0.15m ほど系統的にずれている。
# parcel_cells は既存本番データと同じセル割り当てを保つため、
# 本番座標系に揃えてセルを計算する（parcels.rings / bbox は変換値のまま）。
M_PER_DEG_LAT = 111320.0

DEFAULT_PROVIDER = "法務省（G空間情報センター）"
DEFAULT_DATASET = (
    "登記所備付地図データ 浜松市中央区・浜名区・天竜区（公共座標8系のみ）"
)
# 2025年版 (moj-2025-hamamatsu-v1) sources 行の文面を踏襲する。
DEFAULT_LICENSE_NOTE = (
    "政府標準利用規約2.0準拠。個人の特定・個人情報の収集に使わない。"
    "座標変換（JGD2011平面直角8系→WGS84）を加工。測量精度ではない。"
    "2025年版（moj-2025-hamamatsu-v1）は当時の変換ツールの癖で座標が約3m南にずれており、"
    "2026年版は正しい換算に直したため、区画の位置が約3m動いている"
)
DEFAULT_ATTRIBUTION_TEXT = (
    "出典：登記所備付地図データ 浜松市中央区等（法務省）"
    "（G空間情報センター）を加工して作成"
)

PUBLIC_CRS_RE = re.compile(r"^公共座標\s*(\d+)\s*系$")


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _child_text(elem: ET.Element, ns: str, name: str) -> str:
    child = elem.find(ns + name)
    if child is None or child.text is None:
        return ""
    return child.text.strip()


def _sql_str(value: object) -> str:
    return "'" + str(value).replace("'", "''") + "'"


def _num(value: float) -> str:
    if not math.isfinite(value):
        raise ValueError(f"non-finite coordinate: {value!r}")
    if value == 0:
        value = 0.0
    return json.dumps(value, allow_nan=False)


def _sql_json(value: object) -> str:
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return _sql_str(text)


def parse_city_codes(raw: str) -> set[str]:
    """'22137-22139' や '22137,22138,22139' や '22137' を集合に変換する."""
    codes: set[str] = set()
    for piece in raw.split(","):
        piece = piece.strip()
        if not piece:
            continue
        if "-" in piece:
            start, end = piece.split("-", 1)
            start = start.strip()
            end = end.strip()
            if not start.isdigit() or not end.isdigit():
                raise ValueError(f"invalid city code range: {piece!r}")
            lo, hi = int(start), int(end)
            if lo > hi:
                raise ValueError(f"invalid city code range: {piece!r}")
            width = len(start)
            for n in range(lo, hi + 1):
                codes.add(str(n).zfill(width))
        else:
            if not piece.isdigit():
                raise ValueError(f"invalid city code: {piece!r}")
            codes.add(piece)
    if not codes:
        raise ValueError("--city-codes が空です")
    return codes


def page_number_from_name(name: str) -> str | None:
    """ファイル/エントリ名から第3要素（地区番号）を取り出す.

    例: '22137-0804-102.xml' -> '102', '22137-0804-102.zip' -> '102'.
    """
    base = name.replace("\\", "/").rsplit("/", 1)[-1]
    stem = base
    if stem.lower().endswith(".zip"):
        stem = stem[:-4]
    elif stem.lower().endswith(".xml"):
        stem = stem[:-4]
    parts = stem.split("-")
    if len(parts) >= 3 and parts[2].strip():
        # 一括ZIP本体の '22137-0804-2026.zip' のような年号は地区番号ではないが、
        # それは内側の地区ZIP/XML名を優先することで回避する。
        return parts[2].strip()
    return None


def transformer_for_crs(crs_text: str) -> Transformer | None:
    """ヘッダの「座標系」から平面直角座標→経緯度の Transformer を返す.

    公共座標N系 (N=1..19) は JGD2011 の EPSG:6669..6687 (N=1 -> 6669, N=8 -> 6676)。
    対象外（任意座標系など）は None。
    """
    m = PUBLIC_CRS_RE.match(crs_text or "")
    if not m:
        return None
    zone = int(m.group(1))
    if not 1 <= zone <= 19:
        raise ValueError(f"unsupported 公共座標系: {crs_text!r}")
    epsg = 6668 + zone
    # always_xy=True: 入力 x=東方向(Y), y=北方向(X) / 出力 x=経度, y=緯度
    return Transformer.from_crs(f"EPSG:{epsg}", "EPSG:4326", always_xy=True)


class PointStore:
    """GM_Point の座標を省メモリで保持する.

    P000000001 のような連番IDは array('d') に格納し、それ以外は dict に保持する。
    値は XML の (X, Y) = (北方向, 東方向) の生値。
    """

    DENSE_LIMIT = 5_000_000

    def __init__(self) -> None:
        self._xs = array("d")
        self._ys = array("d")
        self._present = bytearray()
        self._extra: dict[str, tuple[float, float]] = {}

    @staticmethod
    def _dense_index(pid: str | None) -> int | None:
        if pid and pid.startswith("P") and pid[1:].isdigit():
            idx = int(pid[1:])
            if idx <= PointStore.DENSE_LIMIT:
                return idx
        return None

    def put(self, pid: str | None, x: float, y: float) -> None:
        idx = self._dense_index(pid)
        if idx is None:
            if pid is None:
                raise ValueError("GM_Point id がありません")
            self._extra[pid] = (x, y)
            return
        if idx >= len(self._xs):
            grow = idx + 1 - len(self._xs)
            self._xs.extend([0.0] * grow)
            self._ys.extend([0.0] * grow)
            self._present.extend(b"\x00" * grow)
        self._xs[idx] = x
        self._ys[idx] = y
        self._present[idx] = 1

    def get(self, pid: str) -> tuple[float, float]:
        idx = self._dense_index(pid)
        if idx is not None:
            if idx < len(self._present) and self._present[idx]:
                return self._xs[idx], self._ys[idx]
        elif pid in self._extra:
            return self._extra[pid]
        raise KeyError(f"GM_Point が見つかりません: {pid}")


def scan_xml_info(stream) -> dict:
    """Pass 1: ヘッダ・筆一覧・地区外件数をストリーミングで読む.

    座標系が対象外のファイルでも件数報告のため筆を数える。
    """
    header: dict[str, str] = {}
    hudes: list[dict[str, str]] = []
    hude_total = 0
    excluded_outside = 0

    depth = 0
    section = None
    section_name: str | None = None
    hude_elem = None
    hude_depth: int | None = None
    done = False

    for event, elem in ET.iterparse(stream, events=("start", "end")):
        if event == "start":
            depth += 1
            if depth == 1:
                continue
            if depth == 2:
                ln = _local(elem.tag)
                section = elem
                section_name = ln if ln in ("空間属性", "主題属性") else None
            elif hude_elem is None and _local(elem.tag) == "筆":
                hude_elem = elem
                hude_depth = depth
            continue

        ln = _local(elem.tag)

        if hude_elem is not None:
            if elem is hude_elem:
                hude_total += 1
                chiban = _child_text(elem, NS_M, "地番")
                if chiban.startswith("地区外"):
                    excluded_outside += 1
                else:
                    hid = elem.get("id")
                    shape_el = elem.find(NS_M + "形状")
                    shape_id = shape_el.get("idref") if shape_el is not None else None
                    if not hid or not shape_id:
                        raise ValueError(
                            f"筆の id/形状がありません: id={hid!r} shape={shape_id!r}"
                        )
                    hudes.append(
                        {
                            "id": hid,
                            "oaza": _child_text(elem, NS_M, "大字名"),
                            "chome": _child_text(elem, NS_M, "丁目名"),
                            "koaza": _child_text(elem, NS_M, "小字名"),
                            "chiban": chiban,
                            "shape_id": shape_id,
                        }
                    )
                elem.clear()
                hude_elem = None
                hude_depth = None
                if section is not None:
                    section.clear()
            depth -= 1
            continue

        if depth == 2:
            if section_name is None:
                header[ln] = (elem.text or "").strip()
                elem.clear()
            elif ln == section_name:
                # 空間属性 / 主題属性 の終了。図郭など後続は不要なので
                # 主題属性の終了で打ち切る。
                if section_name == "主題属性":
                    done = True
                elem.clear()
                section = None
                section_name = None
            else:
                header[ln] = (elem.text or "").strip()
                elem.clear()
        elif depth == 3:
            if section is not None:
                elem.clear()
                section.clear()
        elif depth > 3:
            elem.clear()

        depth -= 1
        if done:
            break

    return {
        "header": header,
        "hudes": hudes,
        "hude_total": hude_total,
        "excluded_outside": excluded_outside,
    }


def _ring_generators(rel: ET.Element) -> list[str]:
    ring = rel.find(NS_Z + "GM_Ring")
    if ring is None:
        raise ValueError("GM_Ring がありません")
    return [
        g.get("idref")
        for g in ring.findall(NS_Z + "GM_CompositeCurve.generator")
        if g.get("idref")
    ]


def _build_raw_ring(rel: ET.Element, curves: dict[str, list[tuple[float, float]]]) -> list[tuple[float, float]]:
    raw: list[tuple[float, float]] = []
    for cid in _ring_generators(rel):
        cpts = curves.get(cid)
        if cpts is None:
            raise KeyError(f"GM_Curve が見つかりません: {cid}")
        for pt in cpts:
            if not raw or raw[-1] != pt:
                raw.append(pt)
    if not raw:
        raise ValueError("空のリングです")
    if raw[0] != raw[-1]:
        raw.append(raw[0])
    return raw


def _surface_patches(elem: ET.Element) -> list[list[ET.Element]]:
    """GM_Surface の各パッチを [exterior, interior...] のリストで返す."""
    patches: list[list[ET.Element]] = []
    for patch in elem.findall(NS_Z + "GM_Surface.patch"):
        poly = patch.find(NS_Z + "GM_Polygon")
        if poly is None:
            if _local(patch.tag) == "GM_Polygon":
                poly = patch
            else:
                raise ValueError("GM_Surface.patch に GM_Polygon がありません")
        boundary = poly.find(NS_Z + "GM_Polygon.boundary")
        if boundary is None:
            raise ValueError("GM_Polygon.boundary がありません")
        surf_boundary = boundary.find(NS_Z + "GM_SurfaceBoundary")
        if surf_boundary is None:
            raise ValueError("GM_SurfaceBoundary がありません")
        exterior = surf_boundary.find(NS_Z + "GM_SurfaceBoundary.exterior")
        if exterior is None:
            raise ValueError("GM_SurfaceBoundary.exterior がありません")
        rings = [exterior]
        rings.extend(surf_boundary.findall(NS_Z + "GM_SurfaceBoundary.interior"))
        patches.append(rings)
    return patches


def _transform_ring(
    raw: list[tuple[float, float]], transformer: Transformer
) -> list[list[float]]:
    """生座標 (X=北, Y=東) を経緯度に変換し小数6桁に丸める."""
    eastings = [pt[1] for pt in raw]
    northings = [pt[0] for pt in raw]
    lons, lats = transformer.transform(eastings, northings)
    out: list[list[float]] = []
    for lon, lat in zip(lons, lats):
        out.append([round(float(lon), COORD_DECIMALS), round(float(lat), COORD_DECIMALS)])
    return out


def stream_geometry(
    stream,
    transformer: Transformer,
    by_shape: dict[str, list[tuple[int, str, dict[str, str]]]],
    emit_cb,
) -> set[int]:
    """Pass 2: 空間属性をストリーミングで読み、対象形状ごとに emit_cb を呼ぶ."""
    depth = 0
    section = None
    in_space = False
    capture_elem = None
    capture_tag: str | None = None
    capture_depth: int | None = None

    points = PointStore()
    curves: dict[str, list[tuple[float, float]]] = {}
    emitted: set[int] = set()

    def handle(tag: str, elem: ET.Element) -> None:
        if tag == "GM_Point":
            pid = elem.get("id")
            pos = elem.find(NS_Z + "GM_Point.position")
            dp = pos.find(NS_Z + "DirectPosition") if pos is not None else None
            if dp is None:
                raise ValueError(f"GM_Point.position がありません: {pid}")
            x = float(dp.find(NS_Z + "X").text)
            y = float(dp.find(NS_Z + "Y").text)
            points.put(pid, x, y)
            return

        if tag == "GM_Curve":
            cid = elem.get("id")
            if not cid:
                raise ValueError("GM_Curve id がありません")
            orient_el = elem.find(NS_Z + "GM_OrientablePrimitive.orientation")
            reverse = orient_el is not None and (orient_el.text or "").strip() == "-"
            coords: list[tuple[float, float]] = []
            for col in elem.iter(NS_Z + "GM_PointArray.column"):
                ind = col.find(NS_Z + "GM_Position.indirect")
                if ind is not None:
                    ref = ind.find(NS_Z + "GM_PointRef.point")
                    if ref is None or not ref.get("idref"):
                        raise ValueError(f"GM_PointRef.point がありません: {cid}")
                    coords.append(points.get(ref.get("idref")))
                else:
                    direct = col.find(NS_Z + "GM_Position.direct")
                    if direct is None:
                        raise ValueError(f"GM_Position がありません: {cid}")
                    x = float(direct.find(NS_Z + "X").text)
                    y = float(direct.find(NS_Z + "Y").text)
                    coords.append((x, y))
            if reverse:
                coords.reverse()
            curves[cid] = coords
            return

        if tag == "GM_Surface":
            sid = elem.get("id")
            entries = by_shape.get(sid) if sid else None
            if not entries:
                return
            patches = _surface_patches(elem)
            if not patches:
                raise ValueError(f"GM_Surface にパッチがありません: {sid}")
            rings = [
                [_transform_ring(_build_raw_ring(rel, curves), transformer) for rel in patch]
                for patch in patches
            ]
            for idx, pid, attrs in entries:
                emit_cb(idx, pid, attrs, rings)
                emitted.add(idx)
            return

    for event, elem in ET.iterparse(stream, events=("start", "end")):
        if event == "start":
            depth += 1
            if depth == 1:
                continue
            if depth == 2:
                if _local(elem.tag) == "空間属性":
                    section = elem
                    in_space = True
                continue
            if in_space and capture_elem is None and depth == 3:
                ln = _local(elem.tag)
                if ln in ("GM_Point", "GM_Curve", "GM_Surface"):
                    capture_elem = elem
                    capture_tag = ln
                    capture_depth = depth
            continue

        ln = _local(elem.tag)

        if in_space and capture_elem is not None:
            if depth == capture_depth:
                assert capture_tag is not None
                handle(capture_tag, capture_elem)
                capture_elem.clear()
                capture_elem = None
                capture_tag = None
                capture_depth = None
                if section is not None:
                    section.clear()
            depth -= 1
            continue

        if depth == 2:
            if ln == "空間属性" and in_space:
                elem.clear()
                break
            elem.clear()
        elif depth == 3:
            elem.clear()
            if in_space and section is not None:
                section.clear()
        elif depth > 3:
            elem.clear()
        depth -= 1

    return emitted


class OutputWriter:
    def __init__(self, out_dir: Path) -> None:
        self.out_dir = out_dir
        out_dir.mkdir(parents=True, exist_ok=True)
        self.parcels_path = out_dir / "parcels.sql"
        self.cells_path = out_dir / "parcel_cells.sql"
        self.sources_path = out_dir / "sources.sql"
        self.report_path = out_dir / "report.json"
        self._parcels = open(self.parcels_path, "w", encoding="utf-8", newline="\n")
        self._cells = open(self.cells_path, "w", encoding="utf-8", newline="\n")
        fd, tmp_name = tempfile.mkstemp(prefix=".cell_inserts_", suffix=".tmp", dir=out_dir)
        self._cells_inserts_tmp = Path(tmp_name)
        self._cell_inserts = os.fdopen(fd, "w", encoding="utf-8", newline="\n")
        self._closed = False

    def write_deletes(self, pids: list[str]) -> None:
        for start in range(0, len(pids), DELETE_BATCH_SIZE):
            batch = pids[start : start + DELETE_BATCH_SIZE]
            if not batch:
                continue
            self._cells.write(
                "DELETE FROM parcel_cells WHERE pid IN ("
                + ",".join(_sql_str(p) for p in batch)
                + ");\n"
            )

    def write_parcel(
        self,
        pid: str,
        city_code: str,
        attrs: dict[str, str],
        rings: list[list[list[list[float]]]],
        bbox: tuple[float, float, float, float],
        cells: list[int],
        source_version: str,
    ) -> None:
        min_lng, min_lat, max_lng, max_lat = bbox
        rings_json = json.dumps(
            rings, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        )
        cols = (
            "pid, city_code, oaza, chome, koaza, chiban, "
            "min_lng, min_lat, max_lng, max_lat, rings, source_version"
        )
        values = ",".join(
            [
                _sql_str(pid),
                _sql_str(city_code),
                _sql_str(attrs.get("oaza", "")),
                _sql_str(attrs.get("chome", "")),
                _sql_str(attrs.get("koaza", "")),
                _sql_str(attrs.get("chiban", "")),
                _num(min_lng),
                _num(min_lat),
                _num(max_lng),
                _num(max_lat),
                _sql_str(rings_json),
                _sql_str(source_version),
            ]
        )
        self._parcels.write(f"INSERT OR REPLACE INTO parcels ({cols}) VALUES ({values});\n")
        for cell in cells:
            self._cell_inserts.write(
                f"INSERT INTO parcel_cells (cell, pid) VALUES ({cell}, {_sql_str(pid)});\n"
            )

    def write_sources(
        self,
        *,
        source_version: str,
        provider: str,
        dataset: str,
        license_note: str,
        attribution_text: str,
        fetched_at: str,
        row_count: int,
        max_lat_span: float | None,
        max_lng_span: float | None,
    ) -> None:
        span_lat = "NULL" if max_lat_span is None else _num(max_lat_span)
        span_lng = "NULL" if max_lng_span is None else _num(max_lng_span)
        cols = (
            "source_version, provider, dataset, license_note, attribution_text, "
            "fetched_at, row_count, max_lat_span, max_lng_span"
        )
        values = ",".join(
            [
                _sql_str(source_version),
                _sql_str(provider),
                _sql_str(dataset),
                _sql_str(license_note),
                _sql_str(attribution_text),
                _sql_str(fetched_at),
                str(int(row_count)),
                span_lat,
                span_lng,
            ]
        )
        with open(self.sources_path, "w", encoding="utf-8", newline="\n") as f:
            f.write(f"INSERT OR REPLACE INTO sources ({cols}) VALUES ({values});\n")

    def write_report(self, report: dict) -> None:
        with open(self.report_path, "w", encoding="utf-8", newline="\n") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
            f.write("\n")

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._parcels.close()
        self._cell_inserts.close()
        self._cells.close()
        try:
            with open(self.cells_path, "a", encoding="utf-8", newline="\n") as dst:
                with open(self._cells_inserts_tmp, "r", encoding="utf-8") as src:
                    while True:
                        chunk = src.read(1024 * 1024)
                        if not chunk:
                            break
                        dst.write(chunk)
        finally:
            try:
                self._cells_inserts_tmp.unlink()
            except FileNotFoundError:
                pass


class Importer:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.allowed_codes = parse_city_codes(args.city_codes)
        self.writer = OutputWriter(Path(args.output_dir))

        self.files: list[dict] = []
        self.skipped_files: list[dict] = []
        self.municipalities: dict[str, dict] = {}
        self.files_scanned = 0
        self.files_imported = 0
        self.files_skipped = 0
        self.hude_total = 0
        self.excluded_outside = 0
        self.target_hudes = 0
        self.imported_parcels = 0
        self.parcel_cells_total = 0
        self.bbox: tuple[float, float, float, float] | None = None
        self.max_lat_span: float | None = None
        self.max_lng_span: float | None = None

    # ----- report helpers -------------------------------------------------
    def _municipality(self, city_code: str | None, name: str | None) -> dict | None:
        if not city_code:
            return None
        entry = self.municipalities.get(city_code)
        if entry is None:
            entry = {
                "city_code": city_code,
                "name": name or "",
                "files_total": 0,
                "files_imported": 0,
                "files_skipped": 0,
                "hude_total": 0,
                "excluded_outside": 0,
                "target_hudes": 0,
                "imported_parcels": 0,
                "parcel_cells": 0,
            }
            self.municipalities[city_code] = entry
        if name and not entry["name"]:
            entry["name"] = name
        return entry

    def record_file(self, record: dict) -> None:
        self.files.append(record)
        self.files_scanned += 1
        self.hude_total += record["hude_total"]
        self.excluded_outside += record["excluded_outside"]
        self.target_hudes += record["target_hudes"]
        mun = self._municipality(record.get("city_code"), record.get("municipality"))
        if mun is not None:
            mun["files_total"] += 1
            mun["hude_total"] += record["hude_total"]
            mun["excluded_outside"] += record["excluded_outside"]
            mun["target_hudes"] += record["target_hudes"]
        if record["status"] == "imported":
            self.files_imported += 1
            if mun is not None:
                mun["files_imported"] += 1
                mun["imported_parcels"] += record["imported_parcels"]
                mun["parcel_cells"] += record["parcel_cells"]
        else:
            self.files_skipped += 1
            if mun is not None:
                mun["files_skipped"] += 1
            self.skipped_files.append(
                {
                    "file": record["file"],
                    "source": record["source"],
                    "reason": record["reason"],
                    "city_code": record.get("city_code"),
                    "municipality": record.get("municipality"),
                    "page": record.get("page"),
                    "crs": record.get("crs"),
                    "hude_total": record["hude_total"],
                    "excluded_outside": record["excluded_outside"],
                    "target_hudes": record["target_hudes"],
                }
            )

    # ----- parcel emission ------------------------------------------------
    def emit_parcel(
        self,
        pid: str,
        city_code: str,
        attrs: dict[str, str],
        rings: list[list[list[list[float]]]],
        source_version: str,
    ) -> int:
        all_pts = [pt for poly in rings for ring in poly for pt in ring]
        if not all_pts:
            raise ValueError(f"リングが空です: {pid}")
        lngs = [pt[0] for pt in all_pts]
        lats = [pt[1] for pt in all_pts]
        min_lng, max_lng = min(lngs), max(lngs)
        min_lat, max_lat = min(lats), max(lats)

        cell_set: set[int] = set()
        lx0 = math.trunc(min_lng / PARCEL_CELL_DEG)
        lx1 = math.trunc(max_lng / PARCEL_CELL_DEG)
        ly0 = math.trunc(min_lat / PARCEL_CELL_DEG)
        ly1 = math.trunc(max_lat / PARCEL_CELL_DEG)
        for lx in range(lx0, lx1 + 1):
            for ly in range(ly0, ly1 + 1):
                cell_set.add(lx * 100000 + ly)
        cells = sorted(cell_set)

        bbox = (min_lng, min_lat, max_lng, max_lat)
        self.writer.write_parcel(
            pid, city_code, attrs, rings, bbox, cells, source_version
        )

        if self.bbox is None:
            self.bbox = bbox
        else:
            self.bbox = (
                min(self.bbox[0], min_lng),
                min(self.bbox[1], min_lat),
                max(self.bbox[2], max_lng),
                max(self.bbox[3], max_lat),
            )
        lat_span = round(max_lat - min_lat, COORD_DECIMALS)
        lng_span = round(max_lng - min_lng, COORD_DECIMALS)
        self.max_lat_span = (
            lat_span if self.max_lat_span is None else max(self.max_lat_span, lat_span)
        )
        self.max_lng_span = (
            lng_span if self.max_lng_span is None else max(self.max_lng_span, lng_span)
        )

        self.imported_parcels += 1
        self.parcel_cells_total += len(cells)
        return len(cells)

    # ----- XML processing ------------------------------------------------
    def process_xml(
        self,
        *,
        file_label: str,
        source_label: str,
        open_stream,
        page_hint: str | None,
    ) -> None:
        # Pass 1: header + hudes
        with open_stream() as stream:
            scan = scan_xml_info(stream)
        header = scan["header"]
        city_code = header.get("市区町村コード") or None
        municipality = header.get("市区町村名") or None
        crs = header.get("座標系") or ""
        hude_total = scan["hude_total"]
        excluded = scan["excluded_outside"]
        hudes = scan["hudes"]
        target_hudes = len(hudes)

        page = page_number_from_name(file_label) or page_hint
        # XML 内の市区町村コードを優先し、なければファイル名先頭を使う。
        if not city_code:
            m = re.match(r"^(\d{5})-", file_label.rsplit("/", 1)[-1])
            if m:
                city_code = m.group(1)

        transformer = transformer_for_crs(crs)
        skip_reason: str | None = None
        if transformer is None:
            if crs:
                skip_reason = f"座標系が公共座標系ではない: {crs}"
            else:
                skip_reason = "座標系が不明（公共座標系ではない）"
        elif not city_code:
            skip_reason = "市区町村コードが取得できない"
        elif city_code not in self.allowed_codes:
            skip_reason = f"市区町村コードが対象範囲外: {city_code}"
        elif page is None:
            skip_reason = "ファイル名から地区番号（第3要素）を取得できない"

        base_record = {
            "file": file_label,
            "source": source_label,
            "city_code": city_code,
            "municipality": municipality,
            "page": page,
            "crs": crs,
            "hude_total": hude_total,
            "excluded_outside": excluded,
            "target_hudes": target_hudes,
            "imported_parcels": 0,
            "parcel_cells": 0,
        }

        if skip_reason is not None:
            record = dict(base_record, status="skipped", reason=skip_reason)
            self.record_file(record)
            return

        assert transformer is not None and page is not None and city_code is not None
        pid_prefix = f"{city_code}-{page}-"
        entries_by_shape: dict[str, list[tuple[int, str, dict[str, str]]]] = {}
        for idx, hude in enumerate(hudes):
            pid = pid_prefix + hude["id"]
            entries_by_shape.setdefault(hude["shape_id"], []).append((idx, pid, hude))

        pids = [pid_prefix + h["id"] for h in hudes]
        self.writer.write_deletes(pids)

        before_cells = self.parcel_cells_total
        emitted: set[int] = set()

        def emit_cb(idx: int, pid: str, attrs: dict[str, str], rings) -> None:
            self.emit_parcel(pid, city_code, attrs, rings, self.args.source_version)
            emitted.add(idx)

        if entries_by_shape:
            with open_stream() as stream:
                stream_geometry(stream, transformer, entries_by_shape, emit_cb)

        missing = [h["id"] for i, h in enumerate(hudes) if i not in emitted]
        if missing:
            raise ValueError(
                f"{file_label}: 形状が見つからない筆が {len(missing)} 件あります "
                f"(例: {', '.join(missing[:5])})"
            )

        parcels_in_file = len(emitted)
        cells_in_file = self.parcel_cells_total - before_cells
        record = dict(
            base_record,
            status="imported",
            reason=None,
            imported_parcels=parcels_in_file,
            parcel_cells=cells_in_file,
        )
        self.record_file(record)

    # ----- input walking --------------------------------------------------
    def process_stream_source(self, open_stream, file_label: str, source_label: str, page_hint: str | None) -> None:
        self.process_xml(
            file_label=file_label,
            source_label=source_label,
            open_stream=open_stream,
            page_hint=page_hint,
        )

    def process_xml_path(self, path: Path) -> None:
        label = path.name
        source = str(path)
        self.process_stream_source(
            lambda: open(path, "rb"),
            label,
            source,
            page_number_from_name(label),
        )

    def process_zip_file(self, zf: zipfile.ZipFile, source_label: str, outer_name: str) -> None:
        outer_hint = page_number_from_name(outer_name)
        infos = sorted(zf.infolist(), key=lambda i: i.filename)
        nested = [i for i in infos if i.filename.lower().endswith(".zip")]
        xmls = [i for i in infos if i.filename.lower().endswith(".xml")]
        for info in nested:
            if info.is_dir():
                continue
            data = zf.read(info)
            try:
                with zipfile.ZipFile(io.BytesIO(data)) as inner:
                    self.process_zip_file(
                        inner,
                        f"{source_label}::{info.filename}",
                        info.filename,
                    )
            except zipfile.BadZipFile as exc:
                raise ValueError(
                    f"ZIP内のZIPを開けません: {source_label}::{info.filename}"
                ) from exc
        for info in xmls:
            if info.is_dir():
                continue
            label = info.filename.replace("\\", "/").rsplit("/", 1)[-1]
            page = page_number_from_name(info.filename) or outer_hint
            self.process_stream_source(
                lambda info=info: zf.open(info),
                label,
                f"{source_label}::{info.filename}",
                page,
            )

    def walk_input(self, input_path: Path) -> None:
        if not input_path.exists():
            raise FileNotFoundError(f"入力が見つかりません: {input_path}")
        if input_path.is_file():
            self.process_file_path(input_path)
            return
        files: list[Path] = []
        for root, dirs, names in os.walk(input_path):
            dirs.sort()
            for name in sorted(names):
                lower = name.lower()
                if lower.endswith(".xml") or lower.endswith(".zip"):
                    files.append(Path(root) / name)
        for path in files:
            self.process_file_path(path)

    def process_file_path(self, path: Path) -> None:
        lower = path.name.lower()
        if lower.endswith(".zip"):
            with zipfile.ZipFile(path) as zf:
                self.process_zip_file(zf, str(path), path.name)
        elif lower.endswith(".xml"):
            self.process_xml_path(path)
        else:
            raise ValueError(f"未対応の入力ファイル形式です: {path}")

    # ----- finalize -------------------------------------------------------
    def finalize(self) -> dict:
        self.writer.write_sources(
            source_version=self.args.source_version,
            provider=self.args.provider,
            dataset=self.args.dataset,
            license_note=self.args.license_note,
            attribution_text=self.args.attribution_text,
            fetched_at=self.args.fetched_at,
            row_count=self.imported_parcels,
            max_lat_span=self.max_lat_span,
            max_lng_span=self.max_lng_span,
        )
        bbox_obj = None
        if self.bbox is not None:
            bbox_obj = {
                "min_lng": self.bbox[0],
                "min_lat": self.bbox[1],
                "max_lng": self.bbox[2],
                "max_lat": self.bbox[3],
            }
        report = {
            "source_version": self.args.source_version,
            "fetched_at": self.args.fetched_at,
            "city_codes": sorted(self.allowed_codes),
            "files": self.files,
            "skipped_files": self.skipped_files,
            "municipalities": self.municipalities,
            "totals": {
                "files_scanned": self.files_scanned,
                "files_imported": self.files_imported,
                "files_skipped": self.files_skipped,
                "hude_total": self.hude_total,
                "excluded_outside": self.excluded_outside,
                "target_hudes": self.target_hudes,
                "imported_parcels": self.imported_parcels,
                "parcel_cells": self.parcel_cells_total,
            },
            "excluded_outside": self.excluded_outside,
            "bbox": bbox_obj,
        }
        self.writer.write_report(report)
        self.writer.close()
        return report


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description=(
            "登記所備付地図データ（地図XML / G空間ZIP）から PLACE_DB 投入用 SQL を生成する。"
            "本番DBへの接続・投入は行わない。"
        )
    )
    p.add_argument(
        "--input",
        "-i",
        required=True,
        help="入力ZIPファイル、単体XML、または展開済みXML/ZIPのフォルダ",
    )
    p.add_argument(
        "--city-codes",
        "--city-code-range",
        dest="city_codes",
        required=True,
        help="対象市区町村コード。例: 22137-22139 / 22137,22138,22139 / 22137",
    )
    p.add_argument("--source-version", required=True, help="例: moj-2026-hamamatsu-v1")
    p.add_argument("--fetched-at", "--fetched", dest="fetched_at", required=True, help="取得日 例: 2026-04-15")
    p.add_argument(
        "--output-dir",
        "-o",
        default="parcel-import-out",
        help="出力ディレクトリ（既定: ./parcel-import-out）",
    )
    p.add_argument("--provider", default=DEFAULT_PROVIDER)
    p.add_argument("--dataset", default=DEFAULT_DATASET)
    p.add_argument("--license-note", default=DEFAULT_LICENSE_NOTE)
    p.add_argument("--attribution-text", default=DEFAULT_ATTRIBUTION_TEXT)
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_arg_parser().parse_args(argv)
    importer = Importer(args)
    try:
        importer.walk_input(Path(args.input))
        report = importer.finalize()
    except Exception:
        importer.writer.close()
        raise
    totals = report["totals"]
    print(
        "imported parcels={imported_parcels} cells={parcel_cells} "
        "files={files_imported}/{files_scanned} skipped={files_skipped} "
        "excluded_outside={excluded_outside}".format(**totals)
    )
    for skipped in report["skipped_files"]:
        print(f"skip: {skipped['file']} :: {skipped['reason']}")
    print(f"output: {Path(args.output_dir)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
