"""Known lengths. The assertion is the expected metre, not merely that a number came back."""
import math
from pathlib import Path

import ezdxf

from takeoff_worker.dwg_engine.doc_context import DocContext
from takeoff_worker.dwg_engine.linear_extract import extract_linear
from takeoff_worker.dwg_engine.path_length import (
    arc_length,
    classify_overlap,
    meters_from_model,
    polyline_length,
    segment_length,
    spline_length,
    transform_point,
    uniform_scale_length,
)
from takeoff_worker.dwg_engine.rules import LayerRules
from takeoff_worker.dwg_engine.viewport import ViewportRegion

TOLERANCE = 1e-6


def _expect(actual: float, expected: float) -> None:
    deviation = abs(actual - expected)
    assert deviation <= TOLERANCE, f"expected {expected}, got {actual}, deviation {deviation}, tolerance {TOLERANCE}"


def test_straight_bend_arc_and_units():
    _expect(segment_length((0, 0), (10, 0)), 10)
    _expect(polyline_length([(0, 0), (3, 0), (3, 4)]), 7)
    _expect(segment_length((0, 0), (2, 0), bulge=1), math.pi)
    quarter = arc_length(2, 0, 90)
    assert quarter is not None
    _expect(quarter, math.pi)
    assert meters_from_model(1000, 0.001) == 1
    assert meters_from_model(100, 0.01) == 1
    assert meters_from_model(2.5, 1) == 2.5
    assert meters_from_model(10, None) is None
    straight = spline_length([(0, 0), (0, 0), (10, 0), (10, 0)])
    assert straight is not None
    _expect(straight, 10)


def test_rotation_keeps_length_and_non_uniform_scale_does_not_invent_one():
    start = transform_point((0, 0), (5, 5), 35, 2, 2)
    end = transform_point((4, 0), (5, 5), 35, 2, 2)
    _expect(math.hypot(end[0] - start[0], end[1] - start[1]), 8)
    assert uniform_scale_length(4, 2, 2) == 8
    assert uniform_scale_length(4, 2, 0.5) is None


def test_exact_copy_partial_overlap_envelope_and_parallel_pipes():
    run = [(0, 0), (10, 0)]
    assert classify_overlap(run, [(10, 0), (0, 0)], tol=1e-4) == "exact"
    assert classify_overlap(run, [(2, 0), (6, 0)], tol=1e-4) == "partial"
    assert classify_overlap(run, [(0, 0.2), (10, 0.2)], tol=1e-4) == "envelope"
    assert classify_overlap(run, [(0, 2), (10, 2)], tol=1e-4) == "parallel"


def test_dxf_line_of_ten_metres_is_ten_metres(tmp_path: Path):
    path = tmp_path / "ten.dxf"
    doc = ezdxf.new()
    doc.header["$INSUNITS"] = 6
    doc.modelspace().add_line((0, 0), (10, 0), dxfattribs={"layer": "צנרת"})
    doc.saveas(path)
    ctx = DocContext(str(path), LayerRules())
    region = ViewportRegion("Model", 5, 0, 20, 20, set(), 0, 100, 100, 40)
    rows = extract_linear(
        ctx,
        region,
        sheet_key="Model",
        file_id="f",
        width_px=100,
        height_px=100,
        scale_verified=True,
        meters_per_preview_px=1,
        start_id=1,
    )
    assert len(rows) == 1
    _expect(rows[0]["lengthMeters"], 10)


def test_unknown_units_do_not_invent_metres(tmp_path: Path):
    path = tmp_path / "unknown.dxf"
    doc = ezdxf.new()
    doc.header["$INSUNITS"] = 0
    doc.modelspace().add_line((0, 0), (10, 0), dxfattribs={"layer": "צנרת"})
    doc.saveas(path)
    ctx = DocContext(str(path), LayerRules())
    region = ViewportRegion("Model", 5, 0, 20, 20, set(), 0, 100, 100, 40)
    rows = extract_linear(
        ctx,
        region,
        sheet_key="Model",
        file_id="f",
        width_px=100,
        height_px=100,
        scale_verified=False,
        meters_per_preview_px=None,
        start_id=1,
    )
    assert rows[0]["lengthMeters"] is None
