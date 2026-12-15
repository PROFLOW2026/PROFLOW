"""DwgEngine — implements takeoff_worker.engine_api.DwgEngine protocol."""
from __future__ import annotations

import glob
import logging
import os
import shutil
import tempfile
import time
from collections import Counter, defaultdict
from dataclasses import replace
from pathlib import Path

import ezdxf

from ..data.catalog_loader import load_default_catalog
from ..engine_api import EngineOutput, ProgressFn

from ..models import (
    JobOptions,
    LegendTextBox,
    SheetScale,
    SymbolLibraryEntry,
    WorkerDetection,
    WorkerLegendEntry,
    WorkerLinear,
    WorkerSheet,
    WorkerWarning,
    XrefMissing,
    XrefRefRecord,
)
from .convert import (
    conversion_stat_fields,
    find_dwg2dxf,
    libredwg_engine_label,
    resolve_dwg_conversion_integrity,
)
from .corpus_cache import ensure_dxf
from .detections import collect_layout_symbols, collect_paper_space_inserts, dedupe, raw_to_worker
from .doc_context import DocContext
from .exploded import find_exploded_symbols
from .geometry_suggest import annotate_exact_hash_suggestions
from .legend import LEGEND_NAME_RX, collect_drawing_legend_rows, count_anchor_points, count_anchor_rows
from .legend_types import (
    accepted_legend_rows,
    make_legend_row_id,
    socket_bank_signatures,
    legend_geometry_type_map,
    type_map_from_legend_rows,
    uncertain_block_signatures,
)
from .linear_extract import collapse_linear_by_handle, extract_linear
from .preview import render_viewport_png
from .discipline import WorkerDisciplineError, catalog_for_job, job_rules
from .rules import LayerRules
from .sheet_owner import SheetClaim, decide_sheet_owner, is_overview_viewport, model_span_for_overview
from .viewport import pick_sheet_viewport, region_around_points, regions_for_layout
log = logging.getLogger(__name__)

class DwgEngine:
    def __init__(self, rules: LayerRules | None = None):
        self.rules = rules or LayerRules()

    def analyze(
        self,
        path: str,
        file_id: str,
        *,
        kind: str,
        xref_paths: dict[str, str],
        options: JobOptions,
        library: list[SymbolLibraryEntry],
        sheet_keys: set[str] | None = None,
        progress: ProgressFn | None = None,
        xref_fetch=None,
    ) -> EngineOutput:
        t0 = time.perf_counter()
        tmp = tempfile.mkdtemp(prefix="takeoff_dwg_job_")
        warnings: list[WorkerWarning] = []
        stats: dict[str, float] = {}
        versions: dict[str, str] = {"ezdxf": ezdxf.__version__}
        exe = find_dwg2dxf()
        versions["libredwg"] = libredwg_engine_label(exe)

        library_map: dict[str, tuple[str, str]] = {}
        alias_owner: dict[str, tuple[str, str]] = {}
        alias_conflict: set[str] = set()
        for entry in library:
            if entry.signatureKind != "dwg-block" or not entry.signature:
                continue
            pair = (entry.typeKey, (entry.geometryHash or "").strip())
            library_map[entry.signature] = pair
            library_map[entry.signature.lower()] = pair
            for alias in entry.aliases or []:
                key = alias.strip()
                if not key:
                    continue
                previous = alias_owner.get(key.lower())
                if previous is not None and previous != pair:
                    alias_conflict.add(key.lower())
                else:
                    alias_owner[key.lower()] = pair
        for key, pair in alias_owner.items():
            if key in alias_conflict or key in library_map or key.lower() in library_map:
                continue
            library_map[key] = pair
            library_map[key.lower()] = pair

        dxf_path = path
        cleanup_dxf = False
        conversion_integrity: str | None = None
        conversion_drop_count: int | None = None
        conv_unstable = 0
        try:
            if kind == "dwg":
                if progress:
                    progress("detect_type", 5, "ממיר DWG ל-DXF")
                try:
                    anchor_mode = bool(getattr(options, "resolveXrefByAnchor", False))
                    dxf_cached, conv, cache_hit = ensure_dxf(path, cache=Path(tmp) if anchor_mode else None)
                    dxf_path = str(dxf_cached)
                    cleanup_dxf = False
                    stats["dwg_convert_secs"] = float(conv.convert_secs if conv else 0)
                    stats["dwg_convert_cache_hit"] = 1.0 if cache_hit else 0.0
                    if conv and conv.unstable_objects:
                        warnings.append(
                            WorkerWarning(
                                code="dwg_unstable_objects",
                                severity="warning",
                                message=f"LibreDWG reported {conv.unstable_objects} unstable object(s) during conversion",
                                fileId=file_id,
                            )
                        )
                        stats["dwg_unstable_objects"] = float(conv.unstable_objects)
                    conv_unstable = int(conv.unstable_objects or 0) if conv else 0
                    if conv is not None:
                        stats.update(conversion_stat_fields(conv))
                        conversion_drop_count = conv.conversion_drop_count
                        conversion_integrity = resolve_dwg_conversion_integrity(
                            unstable_objects=conv_unstable,
                            conversion_drop_count=conv.conversion_drop_count,
                            stale_attrib=conv.stale_attrib,
                        )
                    else:
                        conversion_integrity = "unknown"
                    if conv is not None and conv.stale_attrib:
                        warnings.append(
                            WorkerWarning(
                                code="conversion_stale_attrib",
                                severity="warning",
                                message="LibreDWG reported a stale ATTRIB subentity during conversion",
                                fileId=file_id,
                            )
                        )
                    if (
                        conv is not None
                        and conv.conversion_drop_count is not None
                        and conv.conversion_drop_count > 0
                    ):
                        warnings.append(
                            WorkerWarning(
                                code="conversion_relevant_drop",
                                severity="warning",
                                message=(
                                    f"LibreDWG JSON listed {conv.conversion_drop_count} relevant object(s) "
                                    "missing from the DXF"
                                ),
                                fileId=file_id,
                            )
                        )
                    if conversion_integrity == "unknown":
                        if conv is not None and conv.conversion_drop_count == 0:
                            unknown_message = (
                                "LibreDWG JSON and DXF relevant-object counts match, "
                                "but both come from the same decoder so DWG coverage is not proven"
                            )
                        else:
                            unknown_message = (
                                "DWG conversion drop count is unknown; conversion integrity is not verified"
                            )
                        warnings.append(
                            WorkerWarning(
                                code="conversion_integrity_unknown",
                                severity="info",
                                message=unknown_message,
                                fileId=file_id,
                            )
                        )
                except Exception as ex:
                    warnings.append(
                        WorkerWarning(
                            code="dwg_convert_failed",
                            severity="error",
                            message=str(ex)[:500],
                            fileId=file_id,
                        )
                    )
                    return EngineOutput(
                        warnings=warnings,
                        versions=versions,
                        stats=stats,
                        conversionIntegrity="unknown",
                    )
            elif kind == "dxf":
                conversion_integrity = "ok"
            elif kind != "dxf":
                warnings.append(
                    WorkerWarning(
                        code="file_type_unsupported",
                        severity="error",
                        message=f"Unsupported kind {kind}",
                        fileId=file_id,
                    )
                )
                return EngineOutput(warnings=warnings, versions=versions)

            if progress:
                    progress("sheets", 15, "טוען DXF")
            src = Path(path)
            size_mb = src.stat().st_size / (1024 * 1024) if src.is_file() else 0.0
            stats["dwg_file_mb"] = size_mb
            max_mb = float(os.environ.get("TAKEOFF_DWG_MAX_MB", "150"))
            if size_mb > max_mb:
                warnings.append(
                    WorkerWarning(
                        code="dwg_large_file",
                        severity="warning",
                        message=f"DWG/DXF file is large ({size_mb:.0f} MB > budget {max_mb:.0f} MB); analysis may be slow",
                        fileId=file_id,
                    )
                )
            try:
                rules = job_rules(getattr(options, "discipline", None), self.rules)
            except WorkerDisciplineError as exc:
                warnings.append(WorkerWarning(code=exc.code, severity="error", message=exc.message, fileId=file_id))
                return EngineOutput(warnings=warnings, versions=versions)
            ctx = DocContext(dxf_path, rules)
            stats["load_secs"] = ctx.load_secs
            stats["insert_candidates"] = float(len(ctx.inserts))
            max_ins = int(os.environ.get("TAKEOFF_DWG_MAX_INSERTS", "50000"))
            if len(ctx.inserts) > max_ins:
                warnings.append(
                    WorkerWarning(
                        code="dwg_insert_budget",
                        severity="warning",
                        message=f"{len(ctx.inserts)} INSERT candidates exceeds budget {max_ins}",
                        fileId=file_id,
                    )
                )

            host_bytes = int(src.stat().st_size) if src.is_file() else 0
            t_xref = time.perf_counter()
            loaded_xrefs, _xref_docs, xref_records, _xref_bindings = self._load_xrefs(
                ctx,
                xref_paths,
                warnings,
                file_id,
                host_bytes=host_bytes,
                xref_fetch=xref_fetch,
                resolve_by_anchor=bool(getattr(options, "resolveXrefByAnchor", False)),
                xref_cache=Path(tmp) if bool(getattr(options, "resolveXrefByAnchor", False)) else None,
            )
            stats["timing_xref_sec"] = round(time.perf_counter() - t_xref, 4)
            stats["xref_files_loaded"] = 0.0
            stats["xref_files_converted"] = 0.0
            stats["boq_external_xref"] = 0.0
            self._missing_xrefs(ctx, loaded_xrefs, warnings, file_id, xref_records)
            if ctx.xrefs:
                warnings.append(
                    WorkerWarning(
                        code="boq_host_file_only",
                        severity="info",
                        message="כתב הכמויות מבוסס על התוכנית הראשית בלבד ואינו כולל אביזרים מקבצים מקושרים",
                        fileId=file_id,
                    )
                )

            try:
                catalog = catalog_for_job(load_default_catalog(), getattr(options, "discipline", None))
            except FileNotFoundError:
                catalog = []
            t_legend = time.perf_counter()
            try:
                collected_rows = collect_drawing_legend_rows(ctx)
            except Exception as ex:
                collected_rows = []
                warnings.append(
                    WorkerWarning(
                        code="legend_rows_read",
                        severity="warning",
                        message=f"Legend detection stopped: {ex}"[:300],
                        fileId=file_id,
                    )
                )
            legend_rows = accepted_legend_rows(collected_rows, catalog)
            legend_types = type_map_from_legend_rows(legend_rows, catalog)
            legend_geometry = legend_geometry_type_map(legend_rows, catalog)
            legend_uncertain = uncertain_block_signatures(legend_rows, catalog)
            warnings.append(
                WorkerWarning(
                    code="legend_rows_read",
                    severity="info",
                    message=(
                        f"Legend rows read: {len(legend_rows)}. "
                        "Text-only tables, images, and irregular pairs were not identified."
                    ),
                    fileId=file_id,
                )
            )
            bank_sigs = socket_bank_signatures(legend_rows)
            legend_names: set[str] = set()
            anchors = count_anchor_points(ctx)
            for row in collected_rows:
                if row.get("x") is None or row.get("y") is None:
                    continue
                anchors.append((float(row["x"]), float(row["y"])))
            # Only the rows that already named a block may pull it into the count.
            # A newly read legend row classifies; it does not add symbols.
            for row in count_anchor_rows(ctx):
                if not (row.get("rawText") or row.get("decodedText")):
                    continue
                if row.get("resolved"):
                    legend_names.add(str(row["resolved"]).lower())
                if row.get("blockName"):
                    legend_names.add(str(row["blockName"]).lower())
            stats["timing_legend_sec"] = round(time.perf_counter() - t_legend, 4)

            sheets_out: list[WorkerSheet] = []
            detections: list[WorkerDetection] = []
            linear_rows: list[dict] = []
            artifacts: dict[str, bytes] = {}
            block_counts: Counter = Counter()

            t_viewports = time.perf_counter()
            layout_names = [
                lay.name
                for lay in ctx.doc.layouts
                if lay.name != "Model" and regions_for_layout(ctx.doc, lay.name)
            ]
            if not layout_names:
                layout_names = ["Model"]

            plan_layouts = [n for n in layout_names if n != "Model"]
            if not plan_layouts:
                plan_layouts = ["Model"]
            # A default Layout1 viewport often contains extra copies of the model.
            # When the drawing also has a named issued sheet, count that sheet only.
            issued = [n for n in plan_layouts if n.casefold() not in {"layout1", "layout"}]
            if issued:
                plan_layouts = issued

            index = 0
            det_seq = 0
            n_layouts = len(plan_layouts)
            issued_regions = [regions_for_layout(ctx.doc, name) for name in plan_layouts]
            stats["timing_viewports_sec"] = round(time.perf_counter() - t_viewports, 4)
            outside_open = True
            t_bbox = time.perf_counter()
            model_height = _model_span_height(ctx)
            stats["timing_bbox_sec"] = round(time.perf_counter() - t_bbox, 4)
            placements: list[dict] = []
            sources_scanned: set[str] = set()

            for i, lname in enumerate(plan_layouts):
                sheet_key = f"layout:{lname}" if lname != "Model" else "model"
                if sheet_keys and sheet_key not in sheet_keys:
                    continue
                pct = 20 + 60 * (i / max(n_layouts, 1))
                if progress:
                    progress("extract", pct, f"גיליון {lname}")

                try:
                    if lname == "Model":
                        from .viewport import ViewportRegion

                        t_bbox_msp = time.perf_counter()
                        try:
                            ext = ctx.model_extents()
                            if ext is not None:
                                x0, y0, x1, y1 = ext
                                cx = (x0 + x1) / 2
                                cy = (y0 + y1) / 2
                                # Pad so MINSERT expansions and block-centers stay inside
                                # the Model window. Span height for overview stays unpadded.
                                span = max(x1 - x0, y1 - y0, 1.0)
                                hw = span / 2 + span + 10_000.0
                                hh = hw
                            else:
                                cx = cy = 0.0
                                hw = hh = 10_000.0
                        except Exception:
                            cx = cy = 0.0
                            hw = hh = 10_000.0
                        ctx.add_stage("bbox", time.perf_counter() - t_bbox_msp, n=1)
                        reg = ViewportRegion(
                            layout_name="Model",
                            cx=cx,
                            cy=cy,
                            hw=hw,
                            hh=hh,
                            frozen_layers=set(),
                            twist_deg=0.0,
                            paper_width=1000.0,
                            paper_height=1000.0,
                            view_height=2 * hh,
                        )
                        t_ins = time.perf_counter()
                        vis, hidden, dup_extra = collect_layout_symbols(
                            ctx,
                            [reg],
                            xref_missing=set(),
                            layout_name=lname,
                            legend_names=legend_names,
                        )
                        ctx.add_stage("insert", time.perf_counter() - t_ins)
                        sources_scanned.add("model")
                        measure_reg = reg
                    else:
                        regs = issued_regions[i] if i < len(issued_regions) else regions_for_layout(ctx.doc, lname)
                        primary = pick_sheet_viewport(regs, ctx)
                        if primary is None:
                            sheets_out.append(
                                WorkerSheet(
                                    sheetKey=sheet_key,
                                    fileId=file_id,
                                    name=lname,
                                    kind="dwg_layout",
                                    index=index,
                                    widthPx=100,
                                    heightPx=100,
                                    analyzed="skipped",
                                    note="לא נמצא viewport תקין",
                                )
                            )
                            index += 1
                            continue
                        all_regions = [reg for group in issued_regions for reg in group]
                        t_ins = time.perf_counter()
                        vis, hidden, dup_extra = collect_layout_symbols(
                            ctx,
                            regs,
                            all_regs=all_regions,
                            xref_missing=set(),
                            layout_name=lname,
                            legend_names=legend_names,
                            include_outside=outside_open,
                        )
                        outside_open = False
                        reg = region_around_points(
                            [(row.x, row.y) for row in vis],
                            layout_name=lname,
                            fallback=primary,
                        ) or primary
                        ctx.add_stage("insert", time.perf_counter() - t_ins)
                        sources_scanned.add("model")
                        sources_scanned.add("viewports")
                        measure_reg = primary

                    t_paper = time.perf_counter()
                    paper_extra = collect_paper_space_inserts(
                        ctx, lname, reg, legend_names=legend_names,
                    )
                    ctx.add_stage("paper", time.perf_counter() - t_paper)
                    if paper_extra:
                        vis = vis + paper_extra
                        sources_scanned.add("paper")

                    png_bytes = b""
                    width_px, height_px = 800, 600
                    note = ""
                    preview_name = None
                    if options.renderPreview and getattr(options, "dwgRenderPreview", True):
                        png_bytes, width_px, height_px, note = render_viewport_png(
                            ctx, reg, max_edge=options.previewMaxEdgePx
                        )
                        preview_name = f"{file_id}_{sheet_key.replace(':', '_')}.png"
                        artifacts[preview_name] = png_bytes
                    scale = self._sheet_scale(ctx, reg, height_px)
                    if dup_extra:
                        warnings.append(
                            WorkerWarning(
                                code="possible_duplicate",
                                severity="info",
                                message=f"Collapsed {dup_extra} stacked duplicate insert(s) on {lname}",
                                fileId=file_id,
                                sheetKey=sheet_key,
                            )
                        )
                        stats[f"dup_extra_{sheet_key}"] = float(dup_extra)

                    t_exploded = time.perf_counter()
                    exploded = (
                        []
                        if self.rules.is_panel_layout(lname)
                        else find_exploded_symbols(ctx, measure_reg, layout_name=lname)
                    )
                    ctx.add_stage("exploded", time.perf_counter() - t_exploded)
                    if exploded:
                        sources_scanned.add("exploded")
                    vis = vis + exploded
                    vis = _mark_legend_zone(vis, anchors, lname)

                    analyzed = "full"

                    cover = regs if lname != "Model" else [reg]
                    partial_windows = [
                        window for window in cover if not is_overview_viewport(window.view_height, model_height)
                    ]
                    overview_windows = [
                        window for window in cover if is_overview_viewport(window.view_height, model_height)
                    ]
                    for raw in vis:
                        in_partial = any(window.contains(raw.x, raw.y) for window in partial_windows)
                        in_overview = any(window.contains(raw.x, raw.y) for window in overview_windows)
                        if in_partial:
                            partial, overview = True, False
                        elif in_overview:
                            partial, overview = False, True
                        elif raw.paper_space:
                            partial, overview = True, False
                        else:
                            if "not_on_issued_sheet" not in raw.reasons:
                                raw.reasons.append("not_on_issued_sheet")
                            partial, overview = False, False
                        placements.append(
                            {
                                "sheet_key": sheet_key,
                                "raw": raw,
                                "reg": reg,
                                "width_px": width_px,
                                "height_px": height_px,
                                "partial": partial,
                                "overview": overview,
                            }
                        )

                    mpp = None
                    if scale.verified and scale.metersPerPreviewPx:
                        mpp = scale.metersPerPreviewPx
                    t_linear = time.perf_counter()
                    lin_rows = extract_linear(
                        ctx,
                        measure_reg,
                        sheet_key=sheet_key,
                        file_id=file_id,
                        width_px=width_px,
                        height_px=height_px,
                        scale_verified=scale.verified,
                        meters_per_preview_px=mpp,
                        start_id=det_seq + 1,
                    )
                    ctx.add_stage("linear", time.perf_counter() - t_linear)
                    for row in lin_rows:
                        pts = row.get("_pts_model") or []
                        in_partial = any(
                            window.contains(x, y) for window in partial_windows for x, y in pts
                        )
                        in_overview = any(
                            window.contains(x, y) for window in overview_windows for x, y in pts
                        )
                        if in_partial:
                            row["_partial"], row["_overview"] = True, False
                        elif in_overview:
                            row["_partial"], row["_overview"] = False, True
                        else:
                            row["_partial"], row["_overview"] = True, False
                        linear_rows.append(row)

                    xrefs_missing: list[XrefMissing] = []

                    sheets_out.append(
                        WorkerSheet(
                            sheetKey=sheet_key,
                            fileId=file_id,
                            name=lname,
                            kind="dwg_model" if lname == "Model" else "dwg_layout",
                            index=index,
                            widthPx=width_px,
                            heightPx=height_px,
                            previewArtifact=preview_name,
                            scale=scale,
                            analyzed=analyzed,
                            note=note,
                            xrefsMissing=xrefs_missing,
                            xrefRefs=xref_records,
                            hiddenByLayers=hidden,
                        )
                    )
                    index += 1
                except Exception as ex:
                    log.exception("sheet failed %s", lname)
                    warnings.append(
                        WorkerWarning(
                            code="sheet_partial",
                            severity="warning",
                            message=f"{lname}: {ex}"[:400],
                            fileId=file_id,
                            sheetKey=sheet_key,
                        )
                    )
                    sheets_out.append(
                        WorkerSheet(
                            sheetKey=sheet_key,
                            fileId=file_id,
                            name=lname,
                            index=index,
                            kind="dwg_layout",
                            widthPx=100,
                            heightPx=100,
                            analyzed="partial",
                            note=str(ex)[:200],
                        )
                    )
                    index += 1

            linear = [WorkerLinear(**row) for row in collapse_linear_by_handle(linear_rows)]
            t_classify = time.perf_counter()
            library_hash_types: dict[str, set[str]] = {}
            for entry in library:
                digest = (entry.geometryHash or "").strip()
                if len(digest) >= 8 and entry.typeKey:
                    library_hash_types.setdefault(digest, set()).add(entry.typeKey)
            det_seq, detections, block_counts = _emit_owned_detections(
                placements,
                file_id=file_id,
                library_map=library_map,
                legend_types=legend_types,
                legend_geometry=legend_geometry,
                library_hash_types=library_hash_types,
                bank_sigs=bank_sigs,
                block_counts=block_counts,
                skip_library_signatures=legend_uncertain,
            )
            annotate_exact_hash_suggestions(detections, library, legend_geometry)
            stats["timing_classify_sec"] = round(time.perf_counter() - t_classify, 4)
            for sheet in sheets_out:
                if any(d.sheetKey == sheet.sheetKey and "xref_missing" in d.reasons for d in detections):
                    sheet.analyzed = "partial"

            if progress:
                progress("legend", 85, "מקרא")
            legend_entries = self._build_legend(
                file_id, legend_rows, legend_types, block_counts, bank_sigs
            )
            _attach_legend_row_ids(detections, legend_entries)
            _expand_legend_zone_neighbors(detections)

            stats["detections"] = float(len(detections))
            _copy_ctx_profile(ctx, stats)
            stats["analyze_secs"] = round(time.perf_counter() - t0, 3)
            stats["classified_library"] = float(
                sum(1 for d in detections if d.typeKey and d.classifiedBy == "library")
            )

            source_order = ["model", "viewports", "paper", "exploded", "xref"]
            sources_list = [s for s in source_order if s in sources_scanned]

            return EngineOutput(
                sheets=sheets_out,
                detections=detections,
                legend=legend_entries,
                linear=linear,
                warnings=warnings,
                artifacts=artifacts,
                versions=versions,
                stats=stats,
                sourcesScanned=sources_list,
                conversionIntegrity=conversion_integrity,  # type: ignore[arg-type]
                conversionDropCount=conversion_drop_count,
            )
        finally:
            if os.path.isdir(tmp):
                shutil.rmtree(tmp, ignore_errors=True)

    def _sheet_scale(self, ctx: DocContext, reg, height_px: int) -> SheetScale:
        if ctx.meters_per_unit is None:
            return SheetScale(verified=False, source="none", note="INSUNITS לא מוגדר")
        model_h = 2 * reg.hh
        if model_h <= 0 or height_px <= 0:
            return SheetScale(verified=False, source="none", note="גובה viewport לא תקין")
        if abs(reg.view_height - model_h) > model_h * 0.02:
            return SheetScale(
                verified=False,
                source="none",
                note="scale_unverified: viewport view_height mismatch",
            )
        mppx = (model_h * ctx.meters_per_unit) / height_px
        return SheetScale(
            ratio=None,
            metersPerPreviewPx=mppx,
            verified=True,
            source="insunits",
            note="insunits + viewport",
        )

    def _load_xrefs(
        self,
        ctx: DocContext,
        xref_paths: dict[str, str],
        warnings: list[WorkerWarning],
        file_id: str,
        *,
        host_bytes: int,
        xref_fetch,
        resolve_by_anchor: bool = False,
        xref_cache: Path | None = None,
    ) -> tuple[set[str], dict[str, DocContext], list[XrefRefRecord], dict[tuple[str, str, str], DocContext] | None]:
        # BOQ never downloads, converts, or merges external XREF files.
        # Nested INSERTs already stored in the host DXF stay in ctx.inserts.
        _ = (xref_paths, warnings, file_id, host_bytes, xref_fetch, resolve_by_anchor, xref_cache)
        records: list[XrefRefRecord] = []
        seen: set[str] = set()
        for xr in ctx.xrefs:
            name = str(xr.get("name") or "")
            if not name or name in seen:
                continue
            seen.add(name)
            records.append(XrefRefRecord(name=name, path=xr.get("path") or None, loaded=False))
        return set(), {}, records, {}

    def _missing_xrefs(
        self,
        ctx: DocContext,
        loaded: set[str],
        warnings: list[WorkerWarning],
        file_id: str,
        records: list[XrefRefRecord],
    ) -> set[str]:
        missing: set[str] = set()
        path_of = {record.name: record.path for record in records}
        for xr in ctx.xrefs:
            n = xr["name"]
            if xr.get("inserted", 0) <= 0:
                continue
            if n in loaded:
                continue
            missing.add(n)
            _ = (warnings, file_id)
            if n not in path_of:
                records.append(XrefRefRecord(name=n, path=xr.get("path") or None, loaded=False))
        return missing

    def _build_legend(
        self,
        file_id: str,
        rows: list[dict],
        legend_types: dict[str, tuple[str, str]],
        block_counts: Counter,
        bank_sigs: set[str] | None = None,
    ) -> list[WorkerLegendEntry]:
        bank_sigs = bank_sigs or set()
        out: list[WorkerLegendEntry] = []
        for row in rows:
            sig = row["signature"]
            hit = legend_types.get(sig) or legend_types.get(sig.lower())
            is_bank = sig in bank_sigs or sig.lower() in bank_sigs
            text = str(row.get("decodedText") or row.get("rawText") or "")
            row_id = make_legend_row_id(
                file_id,
                sig,
                float(row.get("x") or 0.0),
                float(row.get("y") or 0.0),
                text,
            )
            reasons: list[str] = []
            if is_bank and not hit:
                reasons.append("unclassified")
            if not hit and not is_bank:
                reasons.append("legend_unmapped")
            x = row.get("x")
            y = row.get("y")
            text_box = None
            if x is not None and y is not None:
                cx, cy = float(x), float(y)
                text_box = LegendTextBox(x0=cx - 12.0, y0=cy - 12.0, x1=cx + 12.0, y1=cy + 12.0)
            out.append(
                WorkerLegendEntry(
                    key=row_id,
                    fileId=file_id,
                    sheetKey=row.get("sheetKey") or "model",
                    rowIndex=row.get("rowIndex"),
                    rawText=row.get("rawText"),
                    decodedText=row.get("decodedText"),
                    decodedBy=row.get("decodedBy") if row.get("decodedBy") != "none" else None,
                    textBox=text_box,
                    signature=sig,
                    signatureKind="dwg-block",
                    count=int(block_counts.get(sig, 0)),
                    typeKey=hit[0] if hit else None,
                    confidence=hit[1] if hit else ("none" if is_bank else None),
                    reasons=reasons,
                    continuation=bool(row.get("continuation")),
                    continuesFrom=row.get("continuesFrom") or None,
                )
            )
        return out


def _copy_ctx_profile(ctx: DocContext, stats: dict[str, float]) -> None:
    """Promote intra-stage timers/counters onto EngineOutput.stats (stats-only, small)."""
    for name, secs in ctx.stage_secs.items():
        key = f"timing_{name}_sec"
        stats[key] = round(float(stats.get(key, 0.0)) + secs, 4)
    for name, n in ctx.stage_counts.items():
        stats[f"count_{name}"] = float(n)


def _model_span_height(ctx: DocContext) -> float:
    ys: list[float] = []
    for ins in ctx.inserts:
        try:
            ys.append(float(ins.dxf.insert.y))
        except Exception:
            continue
    span = model_span_for_overview(ys)
    if span > 0:
        return span
    try:
        ext = ctx.model_extents()
        if ext is not None:
            return float(ext[3] - ext[1])
    except Exception:
        return 0.0
    return 0.0


def _emit_owned_detections(
    placements: list[dict],
    *,
    file_id: str,
    library_map: dict,
    legend_types: dict,
    bank_sigs: set[str],
    block_counts: Counter,
    legend_geometry: dict | None = None,
    library_hash_types: dict[str, set[str]] | None = None,
    skip_library_signatures: set[str] | None = None,
) -> tuple[int, list[WorkerDetection], Counter]:
    groups: dict[tuple, list[dict]] = {}
    order: list[tuple] = []
    for place in placements:
        raw = place["raw"]
        if raw.source_handle_path:
            key = ("h", tuple(raw.source_handle_path))
        elif raw.source_handle:
            key = ("h", (raw.source_handle,))
        else:
            key = ("noh", place["sheet_key"], id(raw))
        if key not in groups:
            groups[key] = []
            order.append(key)
        groups[key].append(place)
    detections: list[WorkerDetection] = []
    seq = 0
    for key in order:
        group = groups[key]
        decision = decide_sheet_owner(
            [
                SheetClaim(place["sheet_key"], bool(place["partial"]), bool(place["overview"]))
                for place in group
            ]
        )
        chosen = next((place for place in group if place["sheet_key"] == decision.owner_sheet_key), group[0])
        raw = chosen["raw"]
        seq += 1
        d = raw_to_worker(
            raw,
            sheet_key=chosen["sheet_key"],
            file_id=file_id,
            seq=seq,
            reg=chosen["reg"],
            width_px=chosen["width_px"],
            height_px=chosen["height_px"],
            library_map=library_map,
            legend_types=legend_types,
            legend_geometry=legend_geometry,
            library_hash_types=library_hash_types,
            skip_library_signatures=skip_library_signatures,
        )
        if decision.needs_review:
            if "sheet_unassigned" not in d["reasons"]:
                d["reasons"].append("sheet_unassigned")
            d["candidateSheetKeys"] = list(decision.candidate_sheet_keys)
        if d["typeKey"] is None and (d["signature"] in bank_sigs or d["signature"].lower() in bank_sigs):
            d["classifiedBy"] = "none"
            d["confidence"] = "none"
            if "unclassified" not in d["reasons"]:
                d["reasons"].append("unclassified")
        detections.append(WorkerDetection(**d))
        block_counts[d["signature"]] += 1
    _flag_handleless_near_duplicates(detections)
    return seq, detections, block_counts


def _flag_handleless_near_duplicates(detections: list[WorkerDetection]) -> None:
    buckets: dict[tuple, list[WorkerDetection]] = {}
    for row in detections:
        if row.sourceHandle:
            continue
        native = row.native
        nx = round(native.x, 3) if native else round(row.x, 1)
        ny = round(native.y, 3) if native else round(row.y, 1)
        key = (row.signature, nx, ny)
        buckets.setdefault(key, []).append(row)
    for group in buckets.values():
        if len(group) < 2:
            continue
        for row in group:
            if "possible_duplicate" not in row.reasons:
                row.reasons.append("possible_duplicate")


def _attach_legend_row_ids(detections: list[WorkerDetection], legend: list[WorkerLegendEntry]) -> None:
    by_sig: dict[str, list[str]] = {}
    for row in legend:
        if not row.signature or not row.key:
            continue
        by_sig.setdefault(row.signature, []).append(row.key)
        by_sig.setdefault(row.signature.lower(), []).append(row.key)
    for det in detections:
        ids = by_sig.get(det.signature) or by_sig.get(det.signature.lower()) or []
        det.legendRowIds = list(dict.fromkeys(ids))


_LEGEND_ZONE_RADIUS = 12.0
# Preview units of an already-tagged legend cell. Native 12.0 is too small after
# viewport scale (a cell pair can be 70+ model units / ~1.3 preview units).
_LEGEND_CELL_PREVIEW_RADIUS = 2.0


def _is_legend_anchor(x: float, y: float, anchors: list[tuple[float, float]]) -> bool:
    for ax, ay in anchors:
        if abs(x - ax) <= _LEGEND_ZONE_RADIUS and abs(y - ay) <= _LEGEND_ZONE_RADIUS:
            return True
    return False


def _expand_legend_zone_neighbors(detections: list[WorkerDetection]) -> None:
    """Tag leftover symbols that sit in an already-tagged legend cell.

    One pass from existing legend_zone seeds on the same sheet. Does not walk
    outward, and does not match by handle or block name.
    """
    by_sheet: dict[str, list[WorkerDetection]] = defaultdict(list)
    for det in detections:
        by_sheet[det.sheetKey].append(det)
    for group in by_sheet.values():
        seeds = [(det.x, det.y) for det in group if "legend_zone" in (det.reasons or [])]
        if not seeds:
            continue
        for det in group:
            if "legend_zone" in (det.reasons or []):
                continue
            if any(
                abs(det.x - sx) <= _LEGEND_CELL_PREVIEW_RADIUS
                and abs(det.y - sy) <= _LEGEND_CELL_PREVIEW_RADIUS
                for sx, sy in seeds
            ):
                det.reasons.append("legend_zone")


def _mark_legend_zone(vis: list, anchors: list[tuple[float, float]], layout_name: str):
    """Keep legend-table inserts for identification, but tag them so they are not counted."""
    legend_sheet = bool(LEGEND_NAME_RX.search(layout_name or ""))
    tagged = []
    for raw in vis:
        if not legend_sheet and not _is_legend_anchor(raw.x, raw.y, anchors):
            tagged.append(raw)
            continue
        reasons = list(raw.reasons)
        if "legend_zone" not in reasons:
            reasons.append("legend_zone")
        tagged.append(replace(raw, reasons=reasons))
    return tagged


def corpus_7155_path() -> str | None:
    dl = Path(os.environ.get("TAKEOFF_CORPUS", r"C:\Users\ERAN YOSEF\Downloads"))
    hits = glob.glob(str(dl / "FW__*" / "*" / "*" / "7155-A1 - Standard" / "7155-A1.dwg"))
    if hits:
        return hits[0]
    hits = glob.glob(str(dl / "**" / "7155-A1.dwg"), recursive=True)
    return hits[0] if hits else None
