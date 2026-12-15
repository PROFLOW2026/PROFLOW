"""Linear entities on tray/conduit/cable layers.

Metres are copied from preview pixels only when the sheet scale is verified.
Legend cable tags (N2XY and the same family) stay a linear hold: no type, no metres.
Diameter is filled only from an explicit millimetre token. A missing token stays null.
"""
from __future__ import annotations

import math
import re

from .discipline import current_job_discipline
from .doc_context import DocContext
from .path_length import (
    arc_length,
    classify_overlap,
    meters_from_model,
    polyline_length,
    sample_arc,
    segment_length,
    spline_length,
    transform_point,
    uniform_scale_length,
)
from .sheet_owner import SheetClaim, decide_sheet_owner
from .viewport import ViewportRegion, model_to_preview

_CABLE_TAG_RX = re.compile(
    r"(?i)(?:\bN2XY\b|\bN2XH\b|\bN2XSY\b|\bNHXMH\b|\bNYY\b|\bNYM\b|\bXLPE\b|\+\s*\d+\s*CU\b)"
)
_LEGEND_LAYOUT_RX = re.compile(r"(?i)מקרא|legend|LEG|סימון")
_DIAMETER_TOKEN_RX = re.compile(
    r"(?i)(?:(?:Ø|⌀|קוטר|DN|dia\.?)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:mm|מ\"מ|מ״מ|ממ)\b)"
)
_LAYER_TYPE_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(?i)ladder|סולם"), "linear.tray_ladder"),
    (re.compile(r"(?i)\bemt\b"), "linear.conduit_emt"),
    (re.compile(r"(?i)tray|מגש|תעלה"), "linear.tray"),
    (re.compile(r"(?i)conduit|צנרת|צנור"), "linear.conduit"),
    (re.compile(r"(?i)cable|כבל|מוליך"), "linear.cable"),
)


def type_key_for_layer(layer: str) -> str | None:
    """Map a linear layer name to a catalog type. Unknown layers stay untyped."""
    text = layer or ""
    for pattern, key in _LAYER_TYPE_RULES:
        if pattern.search(text):
            return key
    return None


def parse_diameter_mm(text: str) -> float | None:
    """Return millimetres only when the text states a diameter. Cross-section tags are not a diameter."""
    if not text:
        return None
    match = _DIAMETER_TOKEN_RX.search(text)
    if not match:
        return None
    raw = match.group(1) or match.group(2)
    if not raw:
        return None
    value = float(raw)
    if value <= 0 or not math.isfinite(value):
        return None
    return value


def _nearby_radius(meters_per_unit: float | None, length_model: float) -> float:
    if meters_per_unit and meters_per_unit >= 0.5:
        base = 3.0 / meters_per_unit
    elif meters_per_unit and meters_per_unit <= 0.01:
        base = 2.0 / meters_per_unit
    else:
        base = 2000.0
    return max(base, length_model * 0.5)


def _is_short_swatch(meters_per_unit: float | None, length_model: float) -> bool:
    if meters_per_unit:
        return length_model * meters_per_unit <= 1.5
    return length_model <= 1500.0


def is_legend_cable_hold(
    *,
    layer: str,
    nearby_text: str,
    point_count: int,
    layout_name: str,
    length_model: float,
    meters_per_unit: float | None,
) -> bool:
    """Single-line legend cable tags are not measurable runs."""
    if point_count != 2:
        return False
    blob = f"{layer}\n{nearby_text}"
    if not _CABLE_TAG_RX.search(blob):
        return False
    if _LEGEND_LAYOUT_RX.search(layout_name or ""):
        return True
    return _is_short_swatch(meters_per_unit, length_model)


def _model_length(points: list[tuple[float, float]]) -> float:
    return polyline_length(points)


def type_key_for_trade(layer: str, nearby_text: str, discipline: str | None) -> str | None:
    """A typed run needs the system in the layer or the nearby text. Diameter alone is not a system."""
    if discipline in (None, "", "electrical"):
        return type_key_for_layer(layer)
    blob = f"{layer}\n{nearby_text}"
    if discipline == "plumbing":
        if re.search(r"מים\s*קרים|\bCW\b|COLD\s*WATER", blob, re.I):
            return "plumbing.cold_water"
        if re.search(r"מים\s*חמים|\bHW\b|HOT\s*WATER", blob, re.I):
            return "plumbing.hot_water"
        if re.search(r"ביוב|שופכין|SEWAGE", blob, re.I):
            return "plumbing.sewage"
        if re.search(r"מי\s*גשם|RAIN", blob, re.I):
            return "plumbing.rain"
        if re.search(r"ניקוז|DRAIN", blob, re.I):
            return "plumbing.drain"
        return None
    if discipline == "fire_suppression":
        if re.search(r"ספרינקלר|מתז|SPRINK", blob, re.I):
            return "sprinkler.pipe"
        return None
    if discipline == "hvac":
        if re.search(r"תעלת?\s*אוויר|גריל|מפזר|DUCT", blob, re.I):
            return "hvac.duct_rect"
        if re.search(r"צנרת\s*גז|GAS", blob, re.I):
            return "hvac.gas_pipe"
        if re.search(r"ניקוז", blob):
            return "hvac.drain_pipe"
        return None
    if discipline == "communications" and re.search(r"צנרת|תעלה|כבל", blob):
        return "linear.conduit"
    return type_key_for_layer(layer) if discipline in ("communications", "security_elv", "fire_detection") else None


def _collect_texts(ctx: DocContext) -> tuple[list[tuple[float, float, str]], bool]:
    getter = getattr(ctx, "model_texts", None)
    if getter is not None:
        return getter()
    found: list[tuple[float, float, str]] = []
    saw_unreadable = False
    for entity in ctx.doc.modelspace():
        kind = entity.dxftype()
        if kind not in ("TEXT", "MTEXT", "ATTRIB"):
            continue
        try:
            insert = entity.dxf.insert
            x = float(insert.x)
            y = float(insert.y)
        except Exception:
            saw_unreadable = True
            continue
        try:
            if kind == "MTEXT":
                text = str(entity.text or "").strip()
            else:
                text = str(entity.dxf.text or "").strip()
        except Exception:
            saw_unreadable = True
            continue
        if text:
            found.append((x, y, text))
    return found, saw_unreadable


def _texts_near(
    texts: list[tuple[float, float, str]],
    x: float,
    y: float,
    radius: float,
) -> list[str]:
    near: list[tuple[float, str]] = []
    for tx, ty, text in texts:
        distance = math.hypot(tx - x, ty - y)
        if distance <= radius:
            near.append((distance, text))
    near.sort(key=lambda item: item[0])
    return [text for _, text in near]


def _diameter_from_sources(nearby: list[str], layer: str, saw_unreadable: bool) -> tuple[float | None, str]:
    for text in nearby:
        mm = parse_diameter_mm(text)
        if mm is not None:
            return mm, "present"
    layer_mm = parse_diameter_mm(layer)
    if layer_mm is not None:
        return layer_mm, "present"
    if saw_unreadable and not nearby:
        return None, "unreadable"
    if nearby:
        return None, "absent"
    return None, "not_applicable"


def _entity_path(entity) -> tuple[list[tuple[float, float]], float | None] | None:
    kind = entity.dxftype()
    try:
        if kind == "LINE":
            points = [(entity.dxf.start.x, entity.dxf.start.y), (entity.dxf.end.x, entity.dxf.end.y)]
            return points, segment_length(points[0], points[1])
        if kind == "LWPOLYLINE":
            raw = list(entity.get_points("xyb"))
            points = [(row[0], row[1]) for row in raw]
            bulges = [row[2] if len(row) > 2 else 0.0 for row in raw]
            if len(points) < 2:
                return None
            sampled: list[tuple[float, float]] = [points[0]]
            for index in range(len(points) - 1):
                if abs(bulges[index]) < 1e-12:
                    sampled.append(points[index + 1])
                else:
                    sampled.extend(_bulge_samples(points[index], points[index + 1], bulges[index])[1:])
            return sampled, polyline_length(points, bulges)
        if kind == "POLYLINE":
            points = [(vertex.dxf.location.x, vertex.dxf.location.y) for vertex in entity.vertices]
            return (points, polyline_length(points)) if len(points) >= 2 else None
        if kind == "ARC":
            length = arc_length(float(entity.dxf.radius), float(entity.dxf.start_angle), float(entity.dxf.end_angle))
            points = sample_arc(
                (float(entity.dxf.center.x), float(entity.dxf.center.y)),
                float(entity.dxf.radius),
                float(entity.dxf.start_angle),
                float(entity.dxf.end_angle),
            )
            return (points, length) if length is not None else None
        if kind == "SPLINE":
            controls = [(float(point[0]), float(point[1])) for point in entity.control_points]
            length = spline_length(controls)
            return (controls, length) if length is not None else None
    except Exception:
        return None
    return None


def _bulge_samples(start: tuple[float, float], end: tuple[float, float], bulge: float) -> list[tuple[float, float]]:
    chord = math.hypot(end[0] - start[0], end[1] - start[1])
    if chord == 0:
        return [start, end]
    included = 4.0 * math.atan(bulge)
    radius = chord * (1.0 + bulge * bulge) / (4.0 * abs(bulge))
    midpoint = ((start[0] + end[0]) / 2, (start[1] + end[1]) / 2)
    offset = math.sqrt(max(radius * radius - (chord / 2) ** 2, 0.0))
    direction = 1.0 if bulge > 0 else -1.0
    normal = ((start[1] - end[1]) / chord, (end[0] - start[0]) / chord)
    center = (midpoint[0] + normal[0] * offset * direction, midpoint[1] + normal[1] * offset * direction)
    start_angle = math.degrees(math.atan2(start[1] - center[1], start[0] - center[0]))
    return sample_arc(center, radius, start_angle, start_angle + math.degrees(included), 8)


def _iter_linear_geometry(ctx: DocContext, reg: ViewportRegion):
    yield from _visible_linear(ctx, ctx.doc.modelspace(), reg, None, (0.0, 0.0), 0.0, 1.0, 1.0)
    for insert in ctx.inserts:
        name = str(getattr(insert.dxf, "name", "") or "")
        if ctx.rules.is_excluded_block(name):
            continue
        block = ctx.doc.blocks.get(name)
        if block is None:
            continue
        sx = float(insert.dxf.get("xscale", 1.0) or 1.0)
        sy = float(insert.dxf.get("yscale", 1.0) or 1.0)
        rotation = float(insert.dxf.get("rotation", 0.0) or 0.0)
        origin = (float(insert.dxf.insert.x), float(insert.dxf.insert.y))
        prefix = str(getattr(insert.dxf, "handle", "") or name)
        yield from _visible_linear(ctx, block, reg, prefix, origin, rotation, sx, sy)


def _visible_linear(ctx, entities, reg, handle_prefix, origin, rotation, sx, sy):
    for entity in entities:
        layer = getattr(getattr(entity, "dxf", None), "layer", "")
        if not layer or not ctx.rules.is_linear_layer(layer) or not ctx.layer_visible(layer, reg.frozen_layers):
            continue
        parsed = _entity_path(entity)
        if parsed is None:
            continue
        points, length_model = parsed
        if handle_prefix is not None:
            points = [transform_point(point, origin, rotation, sx, sy) for point in points]
            length_model = None if length_model is None else uniform_scale_length(length_model, sx, sy)
        if len(points) < 2:
            continue
        raw_handle = getattr(entity.dxf, "handle", None)
        handle = f"{handle_prefix}:{raw_handle}" if handle_prefix and raw_handle else (str(raw_handle) if raw_handle else None)
        yield entity, points, length_model, handle


def _mark_overlaps(rows: list[dict]) -> list[dict]:
    dropped: set[int] = set()
    for index, row in enumerate(rows):
        if index in dropped:
            continue
        for other in range(index + 1, len(rows)):
            if other in dropped:
                continue
            kind = classify_overlap(row.get("_pts_model") or [], rows[other].get("_pts_model") or [], tol=1e-4)
            if kind == "exact":
                dropped.add(other)
            elif kind == "envelope":
                rows[other]["lengthMeters"] = None
                reasons = list(rows[other].get("reasons") or [])
                if "possible_detail_duplicate" not in reasons:
                    reasons.append("possible_detail_duplicate")
                rows[other]["reasons"] = reasons
            elif kind == "partial":
                for item in (row, rows[other]):
                    reasons = list(item.get("reasons") or [])
                    if "possible_detail_duplicate" not in reasons:
                        reasons.append("possible_detail_duplicate")
                    item["reasons"] = reasons
    return [row for index, row in enumerate(rows) if index not in dropped]


def extract_linear(
    ctx: DocContext,
    reg: ViewportRegion,
    *,
    sheet_key: str,
    file_id: str,
    width_px: int,
    height_px: int,
    scale_verified: bool,
    meters_per_preview_px: float | None,
    start_id: int,
) -> list[dict]:
    out: list[dict] = []
    seq = start_id
    texts, saw_unreadable = _collect_texts(ctx)
    discipline = current_job_discipline()
    for entity, pts_model, length_model, handle in _iter_linear_geometry(ctx, reg):
        layer = entity.dxf.layer
        if not any(reg.contains(x, y) for x, y in pts_model):
            continue
        mid_x = sum(x for x, _ in pts_model) / len(pts_model)
        mid_y = sum(y for _, y in pts_model) / len(pts_model)
        nearby = _texts_near(texts, mid_x, mid_y, _nearby_radius(ctx.meters_per_unit, length_model or 0.0))
        hold = is_legend_cable_hold(
            layer=layer,
            nearby_text="\n".join(nearby),
            point_count=len(pts_model),
            layout_name=reg.layout_name,
            length_model=length_model or 0.0,
            meters_per_unit=ctx.meters_per_unit,
        )
        diameter_mm, attr_presence = _diameter_from_sources(nearby, layer, saw_unreadable)
        pts_px = [model_to_preview(x, y, reg, width_px, height_px) for x, y in pts_model]
        length_px = sum(
            math.hypot(pts_px[i + 1][0] - pts_px[i][0], pts_px[i + 1][1] - pts_px[i][1])
            for i in range(len(pts_px) - 1)
        )
        model_meters = meters_from_model(length_model, ctx.meters_per_unit) if length_model is not None else None
        if scale_verified and model_meters is not None:
            length_m = model_meters
        elif scale_verified and meters_per_preview_px and length_model is not None:
            length_m = length_px * meters_per_preview_px
        else:
            length_m = None
        if hold:
            length_m = None
        out.append(
            dict(
                id=f"{sheet_key}#L{seq}",
                sheetKey=sheet_key,
                fileId=file_id,
                layer=layer,
                typeKey=None if hold else type_key_for_trade(layer, "\n".join(nearby), discipline),
                points=pts_px,
                lengthMeters=length_m,
                lengthPreviewPx=length_px,
                scaleVerified=scale_verified,
                diameterMm=diameter_mm,
                attrPresence=attr_presence,
                **({"sourceHandle": handle} if handle else {}),
                _length_model=length_model,
                _pts_model=pts_model,
            )
        )
        seq += 1
    return _mark_overlaps(out)


def _row_get(row, key, default=None):
    if isinstance(row, dict):
        return row.get(key, default)
    return getattr(row, key, default)


def _length_model(row) -> float:
    value = _row_get(row, "_length_model")
    if value is not None:
        return float(value)
    pts = _row_get(row, "_pts_model") or ()
    if len(pts) >= 2:
        return _model_length(list(pts))
    return float(_row_get(row, "lengthPreviewPx") or 0.0)


def _public_linear_row(row):
    if not isinstance(row, dict):
        return row
    return {key: value for key, value in row.items() if not str(key).startswith("_")}


def collapse_linear_by_handle(rows: list[dict] | list) -> list:
    """One source entity counts once. Keep the full path on the owning sheet.

    Distinct handles stay distinct. Missing handle keeps both rows. A unique
    partial sheet beats an overview window. Equal-length copies keep the first
    owner-sheet row so preview coordinates stay on that sheet.
    """
    groups: dict[str, list] = {}
    order: list[str] = []
    leftover = []
    for row in rows:
        handle = _row_get(row, "sourceHandle")
        if not handle:
            leftover.append(_public_linear_row(row))
            continue
        if handle not in groups:
            groups[handle] = []
            order.append(handle)
        groups[handle].append(row)
    out = []
    for handle in order:
        group = groups[handle]
        decision = decide_sheet_owner(
            [
                SheetClaim(
                    str(_row_get(row, "sheetKey") or ""),
                    bool(_row_get(row, "_partial", True)),
                    bool(_row_get(row, "_overview", False)),
                )
                for row in group
            ]
        )
        longest = max(group, key=_length_model)
        best = _length_model(longest)
        owned = [row for row in group if _row_get(row, "sheetKey") == decision.owner_sheet_key] or group
        full_on_owner = [row for row in owned if _length_model(row) + 1e-9 >= best]
        chosen = full_on_owner[0] if full_on_owner else longest
        public = _public_linear_row(chosen)
        if isinstance(public, dict) and decision.needs_review:
            reasons = list(public.get("reasons") or [])
            if "sheet_unassigned" not in reasons:
                reasons.append("sheet_unassigned")
            public["reasons"] = reasons
            public["candidateSheetKeys"] = list(decision.candidate_sheet_keys)
        out.append(public)
    out.extend(leftover)
    return out
