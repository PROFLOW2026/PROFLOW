"""Layer classification for linear runs. Lengths stay empty without a verified scale."""
from __future__ import annotations

from pathlib import Path

import ezdxf

from takeoff_worker.dwg_engine.doc_context import DocContext
from takeoff_worker.dwg_engine.linear_extract import (
    collapse_linear_by_handle,
    extract_linear,
    is_legend_cable_hold,
    parse_diameter_mm,
    type_key_for_layer,
)
from takeoff_worker.dwg_engine.rules import DEFAULT_RULES
from takeoff_worker.dwg_engine.viewport import ViewportRegion
from takeoff_worker.models import WorkerLinear


def _region() -> ViewportRegion:
    return ViewportRegion(
        layout_name="Model",
        cx=4000,
        cy=4000,
        hw=12000,
        hh=12000,
        frozen_layers=set(),
        twist_deg=0,
        paper_width=1000,
        paper_height=1000,
        view_height=24000,
    )


def _write(path: Path) -> None:
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"] = 4
    for name in ("TRAY", "CABLE", "CONDUIT-25mm", "צנרת"):
        doc.layers.add(name)
    msp = doc.modelspace()
    msp.add_line((0, 8000), (6000, 8000), dxfattribs={"layer": "TRAY"})
    msp.add_line((0, 0), (80, 0), dxfattribs={"layer": "CABLE"})
    msp.add_text("N2XY", dxfattribs={"insert": (40, 20), "height": 8, "layer": "CABLE"})
    msp.add_line((0, 4000), (4000, 4000), dxfattribs={"layer": "CONDUIT-25mm"})
    msp.add_line((0, 6000), (3000, 6000), dxfattribs={"layer": "צנרת"})
    doc.saveas(path)


def test_layer_type_keys_do_not_invent_a_family():
    assert type_key_for_layer("E-TRAY") == "linear.tray"
    assert type_key_for_layer("מגש כבלים") == "linear.tray"
    assert type_key_for_layer("תעלה") == "linear.tray"
    assert type_key_for_layer("CONDUIT-25mm") == "linear.conduit"
    assert type_key_for_layer("צנרת") == "linear.conduit"
    assert type_key_for_layer("CABLE") == "linear.cable"
    assert type_key_for_layer("כבל") == "linear.cable"
    assert type_key_for_layer("S-LINE") is None
    assert DEFAULT_RULES.is_linear_layer("כבל-1") is True
    assert parse_diameter_mm("CONDUIT-25mm") == 25
    assert parse_diameter_mm("N2XY 4x150") is None
    assert parse_diameter_mm("Ø32") == 32


def test_legend_cable_tag_is_a_hold_and_a_long_run_is_not():
    assert is_legend_cable_hold(
        layer="CABLE",
        nearby_text="N2XY",
        point_count=2,
        layout_name="Model",
        length_model=80,
        meters_per_unit=0.001,
    )
    assert is_legend_cable_hold(
        layer="CABLE",
        nearby_text="N2XY 4x16",
        point_count=2,
        layout_name="מקרא",
        length_model=20000,
        meters_per_unit=0.001,
    )
    assert not is_legend_cable_hold(
        layer="CABLE",
        nearby_text="N2XY",
        point_count=2,
        layout_name="Model",
        length_model=10000,
        meters_per_unit=0.001,
    )


def test_extract_classifies_layers_and_withholds_legend_metres(tmp_path: Path):
    path = tmp_path / "linear.dxf"
    _write(path)
    ctx = DocContext(str(path))
    rows = extract_linear(
        ctx,
        _region(),
        sheet_key="layout:F0",
        file_id="f1",
        width_px=1000,
        height_px=1000,
        scale_verified=True,
        meters_per_preview_px=0.001,
        start_id=1,
    )
    parsed = [WorkerLinear(**row) for row in rows]
    by_layer = {row.layer: row for row in parsed}
    tray = by_layer["TRAY"]
    assert tray.typeKey == "linear.tray"
    assert tray.lengthMeters is not None and tray.lengthMeters > 0
    assert tray.diameterMm is None
    assert tray.attrPresence == "not_applicable"

    hold = by_layer["CABLE"]
    assert hold.typeKey is None
    assert hold.lengthMeters is None
    assert hold.diameterMm is None
    assert hold.attrPresence == "absent"

    conduit = by_layer["CONDUIT-25mm"]
    assert conduit.typeKey == "linear.conduit"
    assert conduit.diameterMm == 25
    assert conduit.attrPresence == "present"
    assert conduit.lengthMeters is not None

    pipe = by_layer["צנרת"]
    assert pipe.typeKey == "linear.conduit"
    assert pipe.diameterMm is None
    assert pipe.attrPresence == "not_applicable"
    assert pipe.lengthMeters is not None

    unverified = extract_linear(
        ctx,
        _region(),
        sheet_key="layout:F0",
        file_id="f1",
        width_px=1000,
        height_px=1000,
        scale_verified=False,
        meters_per_preview_px=0.001,
        start_id=1,
    )
    assert all(row["lengthMeters"] is None for row in unverified)


def _lin(sheet: str, handle: str, length: float, *, partial: bool, overview: bool) -> dict:
    return {
        "id": f"{sheet}#L{handle}",
        "sheetKey": sheet,
        "fileId": "f1",
        "layer": "TRAY",
        "typeKey": "linear.tray",
        "points": [(0.0, 0.0), (length, 0.0)],
        "lengthMeters": None,
        "lengthPreviewPx": length,
        "scaleVerified": False,
        "sourceHandle": handle,
        "_length_model": length,
        "_partial": partial,
        "_overview": overview,
    }


def test_collapse_keeps_distinct_handles():
    rows = [
        _lin("layout:F0", "A1", 100, partial=True, overview=False),
        _lin("layout:F0", "B2", 100, partial=True, overview=False),
    ]
    out = collapse_linear_by_handle(rows)
    assert {row["sourceHandle"] for row in out} == {"A1", "B2"}


def test_collapse_unique_partial_beats_overview_and_keeps_full_path():
    rows = [
        _lin("layout:Overview", "H1", 8000, partial=False, overview=True),
        _lin("layout:Floor", "H1", 2000, partial=True, overview=False),
    ]
    out = collapse_linear_by_handle(rows)
    assert len(out) == 1
    assert out[0]["sourceHandle"] == "H1"
    assert out[0]["lengthPreviewPx"] == 8000


def test_collapse_two_partials_keep_visible_unassigned():
    rows = [
        _lin("layout:M1", "H9", 4000, partial=True, overview=False),
        _lin("layout:M2", "H9", 4000, partial=True, overview=False),
    ]
    out = collapse_linear_by_handle(rows)
    assert len(out) == 1
    assert out[0]["sheetKey"] == "layout:M1"
    assert "sheet_unassigned" in (out[0].get("reasons") or [])
    assert out[0]["candidateSheetKeys"] == ["layout:M1", "layout:M2"]


def test_collapse_same_length_stays_on_partial_sheet():
    rows = [
        _lin("layout:Floor", "H1", 8000, partial=True, overview=False),
        _lin("layout:Overview", "H1", 8000, partial=False, overview=True),
    ]
    out = collapse_linear_by_handle(rows)
    assert len(out) == 1
    assert out[0]["sheetKey"] == "layout:Floor"
    assert out[0]["lengthPreviewPx"] == 8000
