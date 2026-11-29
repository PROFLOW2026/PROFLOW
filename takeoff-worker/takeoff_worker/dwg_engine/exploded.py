"""Loose geometry clusters matching block templates (low confidence)."""
from __future__ import annotations

import math
import time
from collections import defaultdict

from .doc_context import DocContext
from .detections import RawInsert, signature_and_class
from .geometry import normalize_segments, segments_match


def _arc_box(cx: float, cy: float, r: float, a0_deg: float, a1_deg: float) -> tuple[float, float, float, float]:
    a0 = math.radians(a0_deg)
    a1 = math.radians(a1_deg)
    if a1 < a0:
        a1 += 2 * math.pi
    xs = [cx + r * math.cos(a0), cx + r * math.cos(a1)]
    ys = [cy + r * math.sin(a0), cy + r * math.sin(a1)]
    for k in range(4):
        ang = k * math.pi / 2
        a = ang
        while a < a0:
            a += 2 * math.pi
        if a0 <= a <= a1:
            xs.append(cx + r * math.cos(a))
            ys.append(cy + r * math.sin(a))
    return min(xs), min(ys), max(xs), max(ys)


def _entity_box(e) -> tuple[float, float, float, float] | None:
    """Axis-aligned box from DXF geometry — same entities exploded already accepted."""
    kind = e.dxftype()
    try:
        if kind == "LINE":
            x0, y0 = float(e.dxf.start.x), float(e.dxf.start.y)
            x1, y1 = float(e.dxf.end.x), float(e.dxf.end.y)
            return min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)
        if kind == "CIRCLE":
            cx, cy, r = float(e.dxf.center.x), float(e.dxf.center.y), float(e.dxf.radius)
            return cx - r, cy - r, cx + r, cy + r
        if kind == "ARC":
            return _arc_box(
                float(e.dxf.center.x),
                float(e.dxf.center.y),
                float(e.dxf.radius),
                float(e.dxf.start_angle),
                float(e.dxf.end_angle),
            )
        if kind == "LWPOLYLINE":
            pts = list(e.get_points("xy"))
            if not pts:
                return None
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            return min(xs), min(ys), max(xs), max(ys)
        if kind == "POLYLINE":
            pts = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
            if not pts:
                return None
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            return min(xs), min(ys), max(xs), max(ys)
        if kind == "HATCH":
            xs: list[float] = []
            ys: list[float] = []
            for path in e.paths:
                if not hasattr(path, "vertices"):
                    continue
                for p in path.vertices:
                    xs.append(p[0])
                    ys.append(p[1])
            if not xs:
                return None
            return min(xs), min(ys), max(xs), max(ys)
    except Exception:
        return None
    return None


def find_exploded_symbols(
    ctx: DocContext,
    reg,
    *,
    layout_name: str = "",
    match_threshold: float = 0.82,
    max_cluster_entities: int = 40,
) -> list[RawInsert]:
    """Group small loose geometry on symbol layers; match block definitions."""
    layout_name = layout_name or getattr(reg, "layout_name", "")
    add = getattr(ctx, "add_stage", None)

    def _stage(name: str, dt: float, n: int = 0) -> None:
        if add is not None:
            add(name, dt, n)

    t_tpl = time.perf_counter()
    symbol_layers = {
        ins.dxf.layer for ins in ctx.inserts if ctx.is_symbol_insert(ins, layout_name=layout_name)
    }
    named = getattr(ctx, "named_block_segments", None)
    templates = named() if named is not None else {}
    if not templates:
        templates = {}
        for b in ctx.doc.blocks:
            name = b.name
            if name.startswith("*") or name.startswith("$"):
                continue
            if ctx.rules.is_excluded_block(name):
                continue
            segs = ctx.block_segments(name)
            if segs:
                templates[name] = segs
    _stage("exploded_templates", time.perf_counter() - t_tpl, n=len(templates))

    t_scan = time.perf_counter()
    by_layer_cell: dict[tuple[str, int, int], list] = defaultdict(list)
    cell = max(reg.hw, reg.hh) / 40
    scan_n = 0
    for e in ctx.doc.modelspace():
        scan_n += 1
        if e.dxftype() not in ("LINE", "CIRCLE", "ARC", "LWPOLYLINE", "POLYLINE", "HATCH"):
            continue
        layer = e.dxf.layer
        if layer not in symbol_layers:
            continue
        if not ctx.layer_visible(layer, reg.frozen_layers):
            continue
        box = _entity_box(e)
        if box is None:
            continue
        x0, y0, x1, y1 = box
        cx = (x0 + x1) / 2
        cy = (y0 + y1) / 2
        if not reg.contains(cx, cy):
            continue
        if max(x1 - x0, y1 - y0) > cell * 3:
            continue
        key = (layer, int((cx - reg.cx) // cell), int((cy - reg.cy) // cell))
        by_layer_cell[key].append((e, x0, y0, x1, y1))
    _stage("exploded_scan", time.perf_counter() - t_scan, n=scan_n)

    t_match = time.perf_counter()
    found: list[RawInsert] = []
    for (layer, _, _), ents in by_layer_cell.items():
        if len(ents) > max_cluster_entities or len(ents) < 2:
            continue
        x0 = min(item[1] for item in ents)
        y0 = min(item[2] for item in ents)
        x1 = max(item[3] for item in ents)
        y1 = max(item[4] for item in ents)
        cx = (x0 + x1) / 2
        cy = (y0 + y1) / 2
        segs = []
        for e, *_rest in ents:
            if e.dxftype() != "LINE":
                continue
            segs.extend(
                normalize_segments(
                    [([(e.dxf.start.x, e.dxf.start.y), (e.dxf.end.x, e.dxf.end.y)], False, False)]
                )
            )
        if not segs:
            continue
        best_name, best_score = None, 0.0
        for name, tpl in templates.items():
            sc = segments_match(segs, tpl)
            if sc > best_score:
                best_name, best_score = name, sc
        if best_name and best_score >= match_threshold:
            resolved = best_name
            sig, _ = signature_and_class(resolved)
            found.append(
                RawInsert(
                    resolved=resolved,
                    layer=layer,
                    x=cx,
                    y=cy,
                    rot=0.0,
                    block_name=best_name,
                    reasons=["possible_exploded_symbol"],
                    tag=None,
                )
            )
    _stage("exploded_match", time.perf_counter() - t_match, n=len(found))
    return found
