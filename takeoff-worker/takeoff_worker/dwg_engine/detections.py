"""INSERT → WorkerDetection rows with de-dup and MINSERT expansion."""
from __future__ import annotations

import math
import time
from collections import defaultdict
from dataclasses import dataclass

from ezdxf.entities import Insert

from takeoff_worker.classify.attr_presence import resolve_attr_presence, resolve_dynamic_presence

from .blocks import inner_symbol_leaves, is_xref_block
from .doc_context import DocContext
from .geometry import block_polys, geometry_hash
from .viewport import ViewportRegion, layout_paper_to_preview, model_to_preview

_CONF_ORDER = ("high", "medium", "low", "none")


@dataclass
class RawInsert:
    resolved: str
    layer: str
    x: float
    y: float
    rot: float
    block_name: str
    reasons: list[str]
    tag: str | None
    geometry_hash: str = ""
    resolution_kind: str = "plain"
    paper_space: bool = False
    inner_leaf_count: int | None = None
    attr_presence: str | None = None
    dynamic_presence: str | None = None
    attr_fingerprint: str | None = None
    dynamic_state: str | None = None
    visibility_state: str | None = None
    source_handle: str | None = None
    source_handle_path: tuple[str, ...] = ()


def entity_handle(entity) -> str | None:
    try:
        handle = getattr(entity.dxf, "handle", None)
        if handle:
            return str(handle)
    except Exception:
        return None
    return None


def _attdef_tags(doc, block_name: str, ctx: DocContext | None = None) -> set[str]:
    cache = getattr(ctx, "_attdef_cache", None) if ctx is not None else None
    if cache is not None and block_name in cache:
        return cache[block_name]
    block = doc.blocks.get(block_name)
    if block is None:
        out: set[str] = set()
        if cache is not None:
            cache[block_name] = out
        return out
    out = set()
    for entity in block:
        if entity.dxftype() != "ATTDEF":
            continue
        try:
            tag = str(entity.dxf.tag or "").strip()
        except Exception:
            tag = ""
        if tag:
            out.add(tag)
    if cache is not None:
        cache[block_name] = out
    return out


def _insert_attrib_values(ins: Insert) -> tuple[dict[str, str], bool]:
    values: dict[str, str] = {}
    try:
        for attrib in ins.attribs:
            tag = str(attrib.dxf.tag or "").strip()
            if not tag:
                continue
            values[tag] = str(attrib.dxf.text or "").strip()
    except Exception:
        return {}, True
    return values, False


def _attr_fingerprint(values: dict[str, str]) -> str:
    if not values:
        return ""
    return "|".join(f"{k}={values[k]}" for k in sorted(values))


def _dynamic_kind(block_name: str, resolution_kind: str) -> bool:
    if block_name.startswith("*"):
        return True
    return resolution_kind in {"dynamic-true-name", "dynamic_block_unresolved", "anonymous"}


def _dynamic_visibility(doc, block_name: str) -> tuple[str | None, bool, bool]:
    """Visibility label (when known), whether visibility is resolved, and whether required XDATA is missing."""
    if not block_name.startswith("*"):
        return None, False, False
    block = doc.blocks.get(block_name)
    if block is None:
        return None, False, True
    has_true_name = False
    try:
        xd = block.block_record.xdata
        if xd is not None and "AcDbDynamicBlockTrueName" in xd.data:
            for code, val in xd.get("AcDbDynamicBlockTrueName"):
                if code == 1000 and str(val).strip():
                    has_true_name = True
                    break
    except Exception:
        pass
    if not has_true_name:
        return None, False, True
    try:
        vdict = block.block.get_extension_dict()
        if vdict is not None:
            for item in vdict:
                name = str(getattr(item, "dxf", item).name if hasattr(item, "dxf") else "").lower()
                if "visibility" in name:
                    return name, True, False
    except Exception:
        pass
    return None, False, True


def _stage(ctx: DocContext, name: str, dt: float, n: int = 0) -> None:
    add = getattr(ctx, "add_stage", None)
    if add is not None:
        add(name, dt, n)


def identity_from_insert(ctx: DocContext, ins: Insert) -> dict:
    t0 = time.perf_counter()
    block_name = ins.dxf.name
    _, resolution_kind, _ = ctx.resolved_name(block_name)
    leaves_cache = getattr(ctx, "_leaves_cache", None)
    if leaves_cache is not None and block_name in leaves_cache:
        leaves = leaves_cache[block_name]
    else:
        leaves = inner_symbol_leaves(ctx.doc, block_name, ctx.rules)
        if leaves_cache is not None:
            leaves_cache[block_name] = leaves
    inner_leaf_count = len(leaves) if len(leaves) > 1 else None

    expected = bool(_attdef_tags(ctx.doc, block_name, ctx))
    values, unreadable = _insert_attrib_values(ins)
    extracted = bool(values)
    attr_presence = resolve_attr_presence(
        attribs_expected=expected,
        attribs_extracted=extracted,
        attribs_unreadable=unreadable and expected,
    )
    fingerprint = _attr_fingerprint(values) if extracted else None

    is_dynamic = _dynamic_kind(block_name, resolution_kind)
    vis_label, vis_resolved, xdata_missing = _dynamic_visibility(ctx.doc, block_name)
    dynamic_presence = resolve_dynamic_presence(
        is_dynamic=is_dynamic,
        visibility_resolved=vis_resolved,
        xdata_missing=xdata_missing and is_dynamic,
    )
    _stage(ctx, "identity", time.perf_counter() - t0, n=1)
    return {
        "inner_leaf_count": inner_leaf_count,
        "attr_presence": attr_presence,
        "dynamic_presence": dynamic_presence,
        "attr_fingerprint": fingerprint or None,
        "dynamic_state": resolution_kind if is_dynamic else None,
        "visibility_state": vis_label,
        "resolution_kind": resolution_kind,
    }


def _identity_defaults(*, resolution_kind: str = "plain", block_name: str = "") -> dict:
    is_dynamic = _dynamic_kind(block_name, resolution_kind)
    return {
        "inner_leaf_count": None,
        "attr_presence": resolve_attr_presence(
            attribs_expected=False,
            attribs_extracted=False,
            attribs_unreadable=False,
        ),
        "dynamic_presence": resolve_dynamic_presence(
            is_dynamic=is_dynamic,
            visibility_resolved=False,
            xdata_missing=is_dynamic,
        ),
        "attr_fingerprint": None,
        "dynamic_state": resolution_kind if is_dynamic else None,
        "visibility_state": None,
        "resolution_kind": resolution_kind,
    }


def block_geometry_hash(ctx: DocContext, block_name: str) -> str:
    """Fingerprint of one block definition. Insert rotation, scale and mirror do not change it."""
    t0 = time.perf_counter()
    cache = getattr(ctx, "_geom_hash_cache", None)
    if cache is None:
        cache = {}
        setattr(ctx, "_geom_hash_cache", cache)
    cached = cache.get(block_name)
    if cached is not None:
        _stage(ctx, "hash", time.perf_counter() - t0, n=0)
        _stage(ctx, "hash_hit", 0.0, n=1)
        return cached
    block = ctx.doc.blocks.get(block_name)
    polys = block_polys(block) if block is not None else []
    digest = geometry_hash(polys) if polys else ""
    cache[block_name] = digest
    _stage(ctx, "hash", time.perf_counter() - t0, n=1)
    return digest


def instance_handle_path(ins: Insert, bx: float, by: float, bases: list[tuple[float, float]]) -> tuple[str, ...]:
    handle = entity_handle(ins)
    if not handle:
        return ()
    if len(bases) <= 1:
        return (handle,)
    return (handle, f"{bx:.6f}:{by:.6f}")


def _minsert_bases(ins: Insert) -> list[tuple[float, float]]:
    rc = int(ins.dxf.get("row_count", 1) or 1)
    cc = int(ins.dxf.get("column_count", 1) or 1)
    rs = float(ins.dxf.get("row_spacing", 0) or 0)
    cs = float(ins.dxf.get("column_spacing", 0) or 0)
    if rc == 1 and cc == 1:
        return [(ins.dxf.insert.x, ins.dxf.insert.y)]
    th = math.radians(ins.dxf.get("rotation", 0.0))
    ox, oy = ins.dxf.insert.x, ins.dxf.insert.y
    out: list[tuple[float, float]] = []
    for r in range(rc):
        for c in range(cc):
            lx, ly = c * cs, r * rs
            x = ox + lx * math.cos(th) - ly * math.sin(th)
            y = oy + lx * math.sin(th) + ly * math.cos(th)
            out.append((x, y))
    return out


def _center_at_base(ctx: DocContext, ins: Insert, bx: float, by: float) -> tuple[float, float]:
    cc = ctx.block_center(ins.dxf.name)
    th = math.radians(ins.dxf.get("rotation", 0.0))
    sx = float(ins.dxf.get("xscale", 1.0) or 1.0)
    sy = float(ins.dxf.get("yscale", 1.0) or 1.0)
    dx, dy = ins.dxf.insert.x, ins.dxf.insert.y
    shift_x, shift_y = bx - dx, by - dy
    ccx = bx + (cc[0] * sx) * math.cos(th) - (cc[1] * sy) * math.sin(th)
    ccy = by + (cc[0] * sx) * math.sin(th) + (cc[1] * sy) * math.cos(th)
    return ccx + shift_x * 0, ccy + shift_y * 0


def nearest_tag(ctx: DocContext, x: float, y: float, max_dist: float = 1200.0) -> str | None:
    """Nearest TEXT/MTEXT tag. Same ATTRIB-first rule as the linear scan (intra-file index)."""
    t0 = time.perf_counter()
    first_attrib, texts, scanned = ctx.tag_index()
    if first_attrib:
        _stage(ctx, "nearest_tag", time.perf_counter() - t0, n=1)
        _stage(ctx, "nearest_tag_ents", 0.0, n=scanned)
        return first_attrib
    best = None
    best_d = max_dist
    candidates = ctx.tag_candidates(x, y, max_dist) if hasattr(ctx, "tag_candidates") else texts
    for px, py, s in candidates:
        d = math.hypot(px - x, py - y)
        if d < best_d:
            best, best_d = s, d
    _stage(ctx, "nearest_tag", time.perf_counter() - t0, n=1)
    _stage(ctx, "nearest_tag_ents", 0.0, n=scanned)
    return best


def collect_sheet_inserts(
    ctx: DocContext,
    reg: ViewportRegion,
    *,
    xref_missing: set[str] | None = None,
    layout_name: str = "",
    extra: list[RawInsert] | None = None,
    legend_names: set[str] | None = None,
) -> tuple[list[RawInsert], int, int]:
    xref_missing = xref_missing or set()
    layout_name = layout_name or reg.layout_name
    legend_names = {n.lower() for n in (legend_names or set()) if n}
    visible: list[RawInsert] = []
    hidden = 0
    for ins in ctx.inserts:
        if not _insert_is_device_candidate(ctx, ins, layout_name, legend_names):
            continue
        layer = ins.dxf.layer
        if ctx.rules.is_panel_layout(layout_name) and layer != "0":
            continue
        rot = float(ins.dxf.get("rotation", 0.0) or 0.0)
        resolved, kind, reasons = ctx.resolved_name(ins.dxf.name)
        if resolved.startswith("*") and not resolved.startswith("block:*geom:"):
            continue
        id_fields = identity_from_insert(ctx, ins)
        bases = _minsert_bases(ins)
        for bx, by in bases:
            cx, cy = _center_at_base(ctx, ins, bx, by)
            if not reg.contains(cx, cy):
                continue
            if not ctx.layer_visible(layer, reg.frozen_layers):
                hidden += 1
                continue
            extra_reasons = list(reasons)
            if id_fields.get("inner_leaf_count") and "multi_accessory_unresolved" not in extra_reasons:
                extra_reasons.append("multi_accessory_unresolved")
            if _layer_from_missing_xref(layer, xref_missing):
                extra_reasons.append("xref_missing")
            tag = nearest_tag(ctx, cx, cy)
            path = instance_handle_path(ins, bx, by, bases)
            visible.append(
                RawInsert(
                    resolved=resolved,
                    layer=layer,
                    x=cx,
                    y=cy,
                    rot=rot,
                    block_name=ins.dxf.name,
                    reasons=extra_reasons,
                    tag=tag,
                    geometry_hash=block_geometry_hash(ctx, ins.dxf.name),
                    resolution_kind=id_fields.get("resolution_kind", kind),
                    inner_leaf_count=id_fields.get("inner_leaf_count"),
                    attr_presence=id_fields.get("attr_presence"),
                    dynamic_presence=id_fields.get("dynamic_presence"),
                    attr_fingerprint=id_fields.get("attr_fingerprint"),
                    dynamic_state=id_fields.get("dynamic_state"),
                    visibility_state=id_fields.get("visibility_state"),
                    source_handle=path[0] if path else entity_handle(ins),
                    source_handle_path=path,
                )
            )
    if extra:
        visible.extend(extra)
    visible, extras = dedupe(visible, ctx)
    return visible, hidden, extras


def collect_layout_symbols(
    ctx: DocContext,
    regs: list[ViewportRegion],
    *,
    all_regs: list[ViewportRegion] | None = None,
    xref_missing: set[str] | None = None,
    layout_name: str = "",
    extra: list[RawInsert] | None = None,
    legend_names: set[str] | None = None,
    include_outside: bool = False,
) -> tuple[list[RawInsert], int, int]:
    """Every relevant symbol on a layout, once.

    A symbol inside several viewports is one device. A symbol outside every
    issued viewport is kept when ``include_outside`` is set, on the first sheet.
    A layer frozen in every viewport that shows the symbol stays hidden.
    """
    xref_missing = xref_missing or set()
    legend_names = {n.lower() for n in (legend_names or set()) if n}
    everywhere = all_regs if all_regs is not None else regs
    visible: list[RawInsert] = []
    hidden = 0
    for ins in ctx.inserts:
        if not _insert_is_device_candidate(ctx, ins, layout_name, legend_names):
            continue
        layer = ins.dxf.layer
        if ctx.rules.is_panel_layout(layout_name) and layer != "0":
            continue
        rot = float(ins.dxf.get("rotation", 0.0) or 0.0)
        resolved, kind, reasons = ctx.resolved_name(ins.dxf.name)
        if resolved.startswith("*") and not resolved.startswith("block:*geom:"):
            continue
        id_fields = identity_from_insert(ctx, ins)
        bases = _minsert_bases(ins)
        for bx, by in bases:
            cx, cy = _center_at_base(ctx, ins, bx, by)
            covering = [reg for reg in regs if reg.contains(cx, cy)]
            if covering:
                if not any(ctx.layer_visible(layer, reg.frozen_layers) for reg in covering):
                    hidden += 1
                    continue
            elif not include_outside or any(reg.contains(cx, cy) for reg in everywhere):
                continue
            elif not ctx.layer_visible(layer, set()):
                hidden += 1
                continue
            extra_reasons = list(reasons)
            if id_fields.get("inner_leaf_count") and "multi_accessory_unresolved" not in extra_reasons:
                extra_reasons.append("multi_accessory_unresolved")
            if _layer_from_missing_xref(layer, xref_missing):
                extra_reasons.append("xref_missing")
            path = instance_handle_path(ins, bx, by, bases)
            visible.append(
                RawInsert(
                    resolved=resolved,
                    layer=layer,
                    x=cx,
                    y=cy,
                    rot=rot,
                    block_name=ins.dxf.name,
                    reasons=extra_reasons,
                    tag=nearest_tag(ctx, cx, cy),
                    geometry_hash=block_geometry_hash(ctx, ins.dxf.name),
                    resolution_kind=id_fields.get("resolution_kind", kind),
                    inner_leaf_count=id_fields.get("inner_leaf_count"),
                    attr_presence=id_fields.get("attr_presence"),
                    dynamic_presence=id_fields.get("dynamic_presence"),
                    attr_fingerprint=id_fields.get("attr_fingerprint"),
                    dynamic_state=id_fields.get("dynamic_state"),
                    visibility_state=id_fields.get("visibility_state"),
                    source_handle=path[0] if path else entity_handle(ins),
                    source_handle_path=path,
                )
            )
    if extra:
        visible.extend(extra)
    visible, extras = dedupe(visible, ctx)
    return visible, hidden, extras


def collect_paper_space_inserts(
    ctx: DocContext,
    layout_name: str,
    reg: ViewportRegion,
    *,
    legend_names: set[str] | None = None,
) -> list[RawInsert]:
    """Paper-layout INSERTs (not seen through viewports). Tagged and kept, not silent omissions."""
    if not layout_name or layout_name == "Model" or ctx.rules.is_panel_layout(layout_name):
        return []
    lay = ctx.doc.layouts.get(layout_name)
    if lay is None:
        return []
    legend_names = {n.lower() for n in (legend_names or set()) if n}
    rows: list[RawInsert] = []
    for entity in lay:
        if entity.dxftype() != "INSERT":
            continue
        if not _insert_is_device_candidate(ctx, entity, layout_name, legend_names):
            continue
        if ctx.rules.is_panel_layout(layout_name) and entity.dxf.layer != "0":
            continue
        resolved, kind, reasons = ctx.resolved_name(entity.dxf.name)
        if resolved.startswith("*") and not resolved.startswith("block:*geom:"):
            continue
        id_fields = identity_from_insert(ctx, entity)
        px = float(entity.dxf.insert.x)
        py = float(entity.dxf.insert.y)
        rot = float(entity.dxf.get("rotation", 0.0) or 0.0)
        extra_reasons = list(reasons)
        extra_reasons.append("paper_space_insert")
        if id_fields.get("inner_leaf_count") and "multi_accessory_unresolved" not in extra_reasons:
            extra_reasons.append("multi_accessory_unresolved")
        rows.append(
            RawInsert(
                resolved=resolved,
                layer=str(entity.dxf.layer or ""),
                x=px,
                y=py,
                rot=rot,
                block_name=entity.dxf.name,
                reasons=extra_reasons,
                tag=None,
                geometry_hash=block_geometry_hash(ctx, entity.dxf.name),
                resolution_kind=id_fields.get("resolution_kind", kind),
                paper_space=True,
                inner_leaf_count=id_fields.get("inner_leaf_count"),
                attr_presence=id_fields.get("attr_presence"),
                dynamic_presence=id_fields.get("dynamic_presence"),
                attr_fingerprint=id_fields.get("attr_fingerprint"),
                dynamic_state=id_fields.get("dynamic_state"),
                visibility_state=id_fields.get("visibility_state"),
                source_handle=entity_handle(entity),
                source_handle_path=tuple(h for h in (entity_handle(entity),) if h),
            )
        )
    if rows:
        rows, _ = dedupe(rows, ctx)
    return rows


def _insert_is_device_candidate(ctx: DocContext, ins: Insert, layout_name: str, legend_names: set[str]) -> bool:
    """Symbol-layer inserts, plus blocks a legend row on this drawing actually names.

    A block name by itself is not enough — ``legend_names`` is filled only from legend rows.
    """
    if ctx.is_symbol_insert(ins, layout_name=layout_name):
        return True
    if ctx.rules.is_excluded_block(ins.dxf.name):
        return False
    if ins.dxf.name.startswith("*") or is_xref_block(ctx.doc, ins.dxf.name):
        return False
    resolved, _, _ = ctx.resolved_name(ins.dxf.name)
    if resolved.startswith("*"):
        return False
    return resolved.lower() in legend_names or ins.dxf.name.lower() in legend_names


def _worse_confidence(a: str, b: str) -> str:
    return _CONF_ORDER[max(_CONF_ORDER.index(a), _CONF_ORDER.index(b))]


def _layer_from_missing_xref(layer: str, missing: set[str]) -> bool:
    if "|" not in layer:
        return False
    return layer.split("|", 1)[0] in missing


def dedupe(rows: list[RawInsert], ctx: DocContext | None = None) -> tuple[list[RawInsert], int]:
    t0 = time.perf_counter()
    groups: dict[tuple, list[RawInsert]] = defaultdict(list)
    for r in rows:
        name = r.resolved.split("block:", 1)[-1] if r.resolved.startswith("block:") else r.resolved
        key = (name, r.layer, round(r.x, 1), round(r.y, 1), round(r.rot, 0))
        groups[key].append(r)
    out: list[RawInsert] = []
    extras = 0
    for grp in groups.values():
        kept: list[RawInsert] = []
        seen_handles: set[str] = set()
        handleless: list[RawInsert] = []
        for raw in grp:
            handle = raw.source_handle
            if handle:
                if handle in seen_handles:
                    extras += 1
                    continue
                seen_handles.add(handle)
                kept.append(raw)
            else:
                handleless.append(raw)
        if handleless:
            kept.append(handleless[0])
            extras += len(handleless) - 1
            if len(handleless) > 1 and "possible_duplicate" not in handleless[0].reasons:
                handleless[0].reasons.append("possible_duplicate")
        out.extend(kept)
    if ctx is not None:
        _stage(ctx, "dups", time.perf_counter() - t0, n=1)
    return out, extras


def signature_and_class(resolved: str) -> tuple[str, str]:
    if resolved.startswith("block:*geom:") or resolved.startswith("block:"):
        if resolved.startswith("block:*geom:"):
            return resolved, resolved.replace("block:", "", 1)
        return resolved, resolved.replace("block:", "", 1)
    return f"block:{resolved}", resolved


def _lookup_type(table: dict, signature: str) -> object | None:
    if signature in table:
        return table[signature]
    low = signature.lower()
    if low in table:
        return table[low]
    return None


def raw_to_worker(
    raw: RawInsert,
    *,
    sheet_key: str,
    file_id: str,
    seq: int,
    reg: ViewportRegion,
    width_px: int,
    height_px: int,
    library_map: dict[str, tuple[str, str]],
    legend_types: dict[str, tuple[str, str]] | None = None,
    legend_geometry: dict[str, tuple[str, str]] | None = None,
    library_hash_types: dict[str, set[str]] | None = None,
    skip_library_signatures: set[str] | None = None,
) -> dict:
    """typeKey comes from a library signature or from a legend row on this drawing.

    Block names such as sw1 / l60 / parabolic never become a type on their own.
    Confidence stays ``none`` when typeKey is null, except geometry that is only a
    candidate (exploded / unresolved dynamic / missing xref) which stays low and untyped.
    """
    signature, raw_class = signature_and_class(raw.resolved)
    if raw.paper_space:
        px, py = layout_paper_to_preview(raw.x, raw.y, reg, width_px, height_px)
    else:
        px, py = model_to_preview(raw.x, raw.y, reg, width_px, height_px)
    legend_types = legend_types or {}
    skip_library = skip_library_signatures or set()
    scrap = "possible_exploded_symbol" in raw.reasons
    type_key = None
    classified = "none"
    conf = "none"
    library_blocked = signature in skip_library or signature.lower() in skip_library
    if not scrap:
        stored = None if library_blocked else _lookup_type(library_map, signature)
        type_key = None
        if isinstance(stored, tuple):
            stored_type, stored_hash = stored
            current_hash = (raw.geometry_hash or "").strip()
            if stored_type and stored_hash and current_hash and stored_hash == current_hash:
                type_key = stored_type
        if type_key:
            classified = "library"
            conf = "high" if not raw.reasons else "low"
        else:
            hit = _lookup_type(legend_types, signature)
            if hit is None and not library_blocked:
                current_hash = (raw.geometry_hash or "").strip()
                hit = (legend_geometry or {}).get(current_hash) if len(current_hash) >= 8 else None
                if hit:
                    lib_types = (library_hash_types or {}).get(current_hash, set())
                    if lib_types and lib_types != {hit[0]}:
                        hit = None
            if hit:
                type_key, leg_conf = hit
                classified = "legend_text"
                conf = leg_conf or "low"
                if raw.reasons:
                    conf = _worse_confidence(conf, "low")
    if not type_key:
        classified = "none"
        conf = "none"
    if scrap or "dynamic_block_unresolved" in raw.reasons or "xref_missing" in raw.reasons:
        if not type_key:
            conf = "low"
        else:
            conf = _worse_confidence(conf, "low")
    reasons = list(dict.fromkeys(raw.reasons))
    if type_key and conf == "low" and "low_confidence" not in reasons:
        reasons.append("low_confidence")
    if raw.paper_space and conf != "none":
        conf = _worse_confidence(conf, "low")
    defaults = _identity_defaults(block_name=raw.block_name, resolution_kind=raw.resolution_kind)
    attr_presence = raw.attr_presence or defaults["attr_presence"]
    dynamic_presence = raw.dynamic_presence or defaults["dynamic_presence"]
    optional: dict = {}
    if raw.inner_leaf_count is not None:
        optional["innerLeafCount"] = raw.inner_leaf_count
    optional["attrPresence"] = attr_presence
    optional["dynamicPresence"] = dynamic_presence
    if raw.attr_fingerprint:
        optional["attrFingerprint"] = raw.attr_fingerprint
    if raw.dynamic_state:
        optional["dynamicState"] = raw.dynamic_state
    if raw.visibility_state:
        optional["visibilityState"] = raw.visibility_state
    if raw.paper_space:
        optional["paperSpace"] = True
    return dict(
        id=f"{sheet_key}#{seq}",
        sheetKey=sheet_key,
        fileId=file_id,
        source="dwg",
        x=px,
        y=py,
        w=12.0,
        h=12.0,
        angleDeg=raw.rot,
        signature=signature,
        signatureKind="dwg-block",
        rawClass=raw_class,
        blockName=raw.block_name,
        layer=raw.layer,
        tagText=raw.tag,
        typeKey=type_key,
        classifiedBy=classified,
        confidence=conf,
        reasons=reasons,
        native=dict(x=raw.x, y=raw.y),
        **({"geometryHash": raw.geometry_hash} if raw.geometry_hash else {}),
        **({"sourceHandle": raw.source_handle} if raw.source_handle else {}),
        **({"sourceHandlePath": list(raw.source_handle_path)} if raw.source_handle_path else {}),
        **optional,
    )