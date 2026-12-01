"""Linear entities on tray/conduit/cable layers.

Metres are copied from preview pixels only when the sheet scale is verified.
Legend cable tags (N2XY and the same family) stay a linear hold: no type, no metres.
Diameter is filled only from an explicit millimetre token. A missing token stays null.
"""
from __future__ import annotations

import math
import re

from .doc_context import DocContext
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
    return sum(
        math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1])
        for i in range(len(points) - 1)
    )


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
    for entity in ctx.doc.modelspace():
        layer = entity.dxf.layer
        if not ctx.rules.is_linear_layer(layer):
            continue
        if not ctx.layer_visible(layer, reg.frozen_layers):
            continue
        kind = entity.dxftype()
        pts_model: list[tuple[float, float]] = []
        try:
            if kind == "LINE":
                pts_model = [(entity.dxf.start.x, entity.dxf.start.y), (entity.dxf.end.x, entity.dxf.end.y)]
            elif kind == "LWPOLYLINE":
                pts_model = [(p[0], p[1]) for p in entity.get_points("xy")]
            elif kind == "POLYLINE":
                pts_model = [(v.dxf.location.x, v.dxf.location.y) for v in entity.vertices]
        except Exception:
            continue
        if len(pts_model) < 2:
            continue
        if not any(reg.contains(x, y) for x, y in pts_model):
            continue
        length_model = _model_length(pts_model)
        mid_x = sum(x for x, _ in pts_model) / len(pts_model)
        mid_y = sum(y for _, y in pts_model) / len(pts_model)
        nearby = _texts_near(texts, mid_x, mid_y, _nearby_radius(ctx.meters_per_unit, length_model))
        hold = is_legend_cable_hold(
            layer=layer,
            nearby_text="\n".join(nearby),
            point_count=len(pts_model),
            layout_name=reg.layout_name,
            length_model=length_model,
            meters_per_unit=ctx.meters_per_unit,
        )
        diameter_mm, attr_presence = _diameter_from_sources(nearby, layer, saw_unreadable)
        pts_px = [model_to_preview(x, y, reg, width_px, height_px) for x, y in pts_model]
        length_px = sum(
            math.hypot(pts_px[i + 1][0] - pts_px[i][0], pts_px[i + 1][1] - pts_px[i][1])
            for i in range(len(pts_px) - 1)
        )
        length_m = length_px * meters_per_preview_px if scale_verified and meters_per_preview_px else None
        if hold:
            length_m = None
        handle = None
        try:
            raw_handle = getattr(entity.dxf, "handle", None)
            if raw_handle:
                handle = str(raw_handle)
        except Exception:
            handle = None
        out.append(
            dict(
                id=f"{sheet_key}#L{seq}",
                sheetKey=sheet_key,
                fileId=file_id,
                layer=layer,
                typeKey=None if hold else type_key_for_layer(layer),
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
    return out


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
