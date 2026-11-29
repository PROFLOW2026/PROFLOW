"""Parsed DXF document — single load, reused across sheets."""
from __future__ import annotations

import math
import time
from collections import defaultdict

import ezdxf
from ezdxf.entities import Insert

from .blocks import is_xref_block, resolve_block_name
from .geometry import block_bbox_center, block_polys, normalize_segments
from .rules import LayerRules


INSUNITS_TO_METERS = {
    0: None,
    1: 0.0254,  # inches
    2: 0.3048,  # feet
    4: 0.001,  # mm
    5: 0.01,  # cm
    6: 1.0,  # m
}


class DocContext:
    def __init__(self, path: str, rules: LayerRules | None = None):
        t0 = time.perf_counter()
        self.path = path
        self.rules = rules or LayerRules()
        self.doc = ezdxf.readfile(path)
        self.load_secs = time.perf_counter() - t0
        self._center_cache: dict[str, tuple[float, float]] = {}
        self._seg_cache: dict[str, list] = {}
        self._resolved_cache: dict[str, tuple[str, str, tuple[str, ...]]] = {}
        self._tag_index: tuple[str | None, list[tuple[float, float, str]], int] | None = None
        self._tag_grid: dict[tuple[int, int], list[tuple[float, float, str]]] | None = None
        self._all_model_texts: tuple[list[tuple[float, float, str]], bool] | None = None
        self._model_extents: tuple[float, float, float, float] | None = None
        self._named_block_segs: dict[str, list] | None = None
        self._leaves_cache: dict[str, list[str]] = {}
        self._attdef_cache: dict[str, set[str]] = {}
        self.stage_secs: dict[str, float] = {}
        self.stage_counts: dict[str, int] = {}
        self.off_layers = {
            l.dxf.name for l in self.doc.layers if l.is_off() or l.is_frozen()
        }
        self.inserts = [e for e in self.doc.modelspace() if e.dxftype() == "INSERT"]
        ins = int(self.doc.header.get("$INSUNITS", 0))
        self.meters_per_unit = INSUNITS_TO_METERS.get(ins)
        self.xrefs = self._list_xrefs()

    def block_center(self, name: str) -> tuple[float, float]:
        if name not in self._center_cache:
            b = self.doc.blocks.get(name)
            self._center_cache[name] = block_bbox_center(b) if b else (0.0, 0.0)
        return self._center_cache[name]

    def block_segments(self, name: str):
        if name not in self._seg_cache:
            b = self.doc.blocks.get(name)
            self._seg_cache[name] = normalize_segments(block_polys(b)) if b else []
        return self._seg_cache[name]

    def insert_center(self, ins: Insert) -> tuple[float, float]:
        x, y = ins.dxf.insert.x, ins.dxf.insert.y
        cc = self.block_center(ins.dxf.name)
        th = math.radians(ins.dxf.get("rotation", 0.0))
        sx = float(ins.dxf.get("xscale", 1.0) or 1.0)
        sy = float(ins.dxf.get("yscale", 1.0) or 1.0)
        ccx = x + (cc[0] * sx) * math.cos(th) - (cc[1] * sy) * math.sin(th)
        ccy = y + (cc[0] * sx) * math.sin(th) + (cc[1] * sy) * math.cos(th)
        return ccx, ccy

    def _list_xrefs(self) -> list[dict]:
        counts = defaultdict(int)
        for e in self.inserts:
            counts[e.dxf.name] += 1
        out = []
        for b in self.doc.blocks:
            if not is_xref_block(self.doc, b.name):
                continue
            path = ""
            try:
                path = str(getattr(b.block.dxf, "xref_path", "") or "")
            except Exception:
                pass
            out.append(
                {
                    "name": b.name,
                    "path": path,
                    "inserted": counts.get(b.name, 0),
                }
            )
        return out

    def layer_visible(self, layer: str, frozen: set[str]) -> bool:
        return layer not in self.off_layers and layer not in frozen

    def is_symbol_insert(self, ins: Insert, *, layout_name: str = "") -> bool:
        if self.rules.is_excluded_block(ins.dxf.name):
            return False
        if is_xref_block(self.doc, ins.dxf.name):
            return False
        if ins.dxf.name.startswith("*Model"):
            return False
        return self.rules.is_symbol_layer(ins.dxf.layer, layout_name=layout_name)

    def add_stage(self, name: str, dt: float = 0.0, n: int = 0) -> None:
        if dt:
            self.stage_secs[name] = self.stage_secs.get(name, 0.0) + dt
        if n:
            self.stage_counts[name] = self.stage_counts.get(name, 0) + n

    def resolved_name(self, insert_name: str) -> tuple[str, str, list[str]]:
        t0 = time.perf_counter()
        cached = self._resolved_cache.get(insert_name)
        if cached is not None:
            self.add_stage("resolved", time.perf_counter() - t0, n=1)
            self.add_stage("resolved_hit", 0.0, n=1)
            return cached[0], cached[1], list(cached[2])
        try:
            name, kind, reasons = resolve_block_name(self.doc, insert_name)
            frozen = (name, kind, tuple(reasons))
            self._resolved_cache[insert_name] = frozen
            return name, kind, list(reasons)
        finally:
            self.add_stage("resolved", time.perf_counter() - t0, n=1)

    def tag_index(self) -> tuple[str | None, list[tuple[float, float, str]], int]:
        """One modelspace pass: first ATTRIB text (iteration order) + TEXT/MTEXT ≤16 chars."""
        self._ensure_text_scan()
        assert self._tag_index is not None
        return self._tag_index

    def model_texts(self) -> tuple[list[tuple[float, float, str]], bool]:
        """All modelspace TEXT/MTEXT/ATTRIB strings, scanned once with tag_index."""
        self._ensure_text_scan()
        assert self._all_model_texts is not None
        return self._all_model_texts

    def tag_candidates(self, x: float, y: float, max_dist: float) -> list[tuple[float, float, str]]:
        """Nearby short TEXT/MTEXT from the intra-file tag grid (cell = max_dist)."""
        _, texts, _ = self.tag_index()
        if not texts:
            return []
        cell = max_dist if max_dist > 0 else 1200.0
        if self._tag_grid is None:
            grid: dict[tuple[int, int], list[tuple[float, float, str]]] = defaultdict(list)
            for item in texts:
                grid[(int(item[0] // cell), int(item[1] // cell))].append(item)
            self._tag_grid = grid
        gx, gy = int(x // cell), int(y // cell)
        out: list[tuple[float, float, str]] = []
        for ix in (gx - 1, gx, gx + 1):
            for iy in (gy - 1, gy, gy + 1):
                bucket = self._tag_grid.get((ix, iy))
                if bucket:
                    out.extend(bucket)
        return out

    def named_block_segments(self) -> dict[str, list]:
        """Block fingerprints for exploded matching — built once per drawing."""
        if self._named_block_segs is not None:
            return self._named_block_segs
        out: dict[str, list] = {}
        for b in self.doc.blocks:
            name = b.name
            if name.startswith("*") or name.startswith("$"):
                continue
            if self.rules.is_excluded_block(name):
                continue
            segs = self.block_segments(name)
            if segs:
                out[name] = segs
        self._named_block_segs = out
        return out

    def _ensure_text_scan(self) -> None:
        if self._tag_index is not None:
            return
        first_attrib: str | None = None
        short: list[tuple[float, float, str]] = []
        all_texts: list[tuple[float, float, str]] = []
        unreadable = False
        scanned = 0
        for e in self.doc.modelspace():
            scanned += 1
            kind = e.dxftype()
            if kind not in ("TEXT", "MTEXT", "ATTRIB"):
                continue
            try:
                insert = e.dxf.insert
                px = float(insert.x)
                py = float(insert.y)
                if kind == "MTEXT":
                    s = str(e.text or "").strip()
                else:
                    s = str(e.dxf.text or "").strip()
            except Exception:
                unreadable = True
                continue
            if kind == "ATTRIB":
                if s and first_attrib is None:
                    first_attrib = s
                if s:
                    all_texts.append((px, py, s))
                continue
            if s:
                all_texts.append((px, py, s))
                if len(s) <= 16:
                    short.append((px, py, s))
        self._tag_index = (first_attrib, short, scanned)
        self._all_model_texts = (all_texts, unreadable)

    def model_extents(self) -> tuple[float, float, float, float] | None:
        """Cached drawing extents. Prefer DXF header, then INSERT span — never a second full bbox scan."""
        if self._model_extents is not None:
            return self._model_extents
        header = self._header_extents()
        inserts = self._insert_extents()
        chosen = None
        if header and inserts:
            hx0, hy0, hx1, hy1 = header
            ix0, iy0, ix1, iy1 = inserts
            chosen = (min(hx0, ix0), min(hy0, iy0), max(hx1, ix1), max(hy1, iy1))
        else:
            chosen = header or inserts
        self._model_extents = chosen
        return chosen

    def _header_extents(self) -> tuple[float, float, float, float] | None:
        try:
            extmin = self.doc.header.get("$EXTMIN")
            extmax = self.doc.header.get("$EXTMAX")
            if extmin is None or extmax is None:
                return None
            x0, y0 = float(extmin.x), float(extmin.y)
            x1, y1 = float(extmax.x), float(extmax.y)
            if x1 > x0 and y1 > y0:
                return (x0, y0, x1, y1)
        except Exception:
            return None
        return None

    def _insert_extents(self) -> tuple[float, float, float, float] | None:
        if not self.inserts:
            return None
        xs: list[float] = []
        ys: list[float] = []
        for ins in self.inserts:
            try:
                xs.append(float(ins.dxf.insert.x))
                ys.append(float(ins.dxf.insert.y))
            except Exception:
                continue
        if not xs:
            return None
        return (min(xs), min(ys), max(xs), max(ys))