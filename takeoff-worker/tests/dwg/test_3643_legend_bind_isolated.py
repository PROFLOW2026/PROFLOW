"""Isolated 3643 host DWG — legend bind and professional types. Skip when the file is absent."""
from __future__ import annotations

from pathlib import Path

import pytest

from takeoff_worker.classify.pipeline_classify import classify_detections, classify_legend_entries
from takeoff_worker.data.catalog_loader import load_default_catalog
from takeoff_worker.dwg_engine.engine import DwgEngine
from takeoff_worker.models import JobOptions

CANDIDATES = (
    Path(__file__).resolve().parents[3] / "tmp-3096-el" / "3643-EL - Standard" / "3643-EL.dwg",
    Path(r"C:\Users\ERAN YOSEF\Downloads\3643-EL - Standard\3643-EL.dwg"),
)


def _dwg() -> Path:
    for path in CANDIDATES:
        if path.is_file():
            return path
    pytest.skip("3643-EL.dwg not on this machine")


@pytest.fixture(scope="module")
def classified():
    path = _dwg()
    catalog = load_default_catalog()
    out = DwgEngine().analyze(
        str(path),
        "3643",
        kind="dwg",
        xref_paths={},
        options=JobOptions(renderPreview=False, previewMaxEdgePx=2048),
        library=[],
    )
    legend = classify_legend_entries(out.legend, catalog, library=[])
    detections = classify_detections(out.detections, catalog=catalog, library=[], legend=legend)
    return legend, detections


def _block(det) -> str:
    name = getattr(det, "blockName", None) or det.signature or ""
    return str(name).replace("block:", "").lower()


def test_named_legend_rows_bind_to_plan_without_counting_legend(classified):
    legend, detections = classified
    plan = [d for d in detections if "legend_zone" not in (d.reasons or [])]
    by_sig = {}
    for row in legend:
        by_sig.setdefault((row.signature or "").lower(), []).append(row)
    for needle in ("9e", "8e", "80e"):
        assert by_sig.get(f"block:{needle}"), f"legend extraction missed {needle}"
    for needle in ("9e", "13e", "13te", "22e", "17e", "8e", "80e"):
        rows = by_sig.get(f"block:{needle}", [])
        if not rows:
            continue
        members = [d for d in plan if _block(d) == needle]
        if members:
            assert all(d.legendRowIds for d in members), f"{needle} plan occurrences missing legendRowIds"
        legend_zone = [d for d in detections if _block(d) == needle and "legend_zone" in (d.reasons or [])]
        assert legend_zone or members, f"{needle} extracted but neither legend-zone nor plan copies found"


def test_6e_stays_untyped_and_8e_is_dedicated(classified):
    legend, detections = classified
    plan = [d for d in detections if "legend_zone" not in (d.reasons or [])]
    six = [d for d in plan if _block(d) == "6e"]
    assert six
    assert all(d.typeKey is None for d in six)
    eight = [d for d in plan if _block(d) == "8e"]
    if eight:
        assert {d.typeKey for d in eight} <= {"power.socket.dedicated", None}
        assert "power.socket.dedicated" in {d.typeKey for d in eight}
    wall = [d for d in plan if _block(d) == "222e"]
    if wall:
        assert "power.socket.ip" not in {d.typeKey for d in wall}
    eighty = [d for d in plan if _block(d) == "80e"]
    if eighty:
        assert all(d.typeKey is None for d in eighty)
