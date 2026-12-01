from takeoff_worker.dwg_engine.engine import _expand_legend_zone_neighbors
from takeoff_worker.models import WorkerDetection


def _det(*, det_id: str, x: float, y: float, reasons: list[str], sheet: str = "layout:F0") -> WorkerDetection:
    return WorkerDetection(
        id=det_id,
        sheetKey=sheet,
        fileId="f",
        source="dwg",
        x=x,
        y=y,
        signature="shape:cell",
        signatureKind="dwg-block",
        rawClass="insert",
        confidence="none",
        reasons=list(reasons),
    )


def test_legend_zone_reason_allowed():
    d = WorkerDetection(
        id="p1#1",
        sheetKey="p1",
        fileId="f",
        source="pdf",
        x=1,
        y=1,
        signature="shape:x",
        signatureKind="pdf-shape",
        rawClass="legend_margin",
        confidence="none",
        reasons=["legend_zone"],
    )
    assert "legend_zone" in d.reasons


def test_legend_cell_neighbor_is_tagged_without_name_or_handle():
    seed = _det(det_id="s", x=304.03, y=41.60, reasons=["legend_zone"])
    neighbor = _det(det_id="n", x=304.03, y=42.92, reasons=["unclassified"])
    far = _det(det_id="f", x=200.0, y=80.0, reasons=["unclassified"])
    other_sheet = _det(det_id="o", x=304.03, y=42.92, reasons=["unclassified"], sheet="layout:M1")
    _expand_legend_zone_neighbors([seed, neighbor, far, other_sheet])
    assert "legend_zone" in neighbor.reasons
    assert "legend_zone" not in far.reasons
    assert "legend_zone" not in other_sheet.reasons


def test_legend_zone_neighbor_does_not_walk_beyond_seed_radius():
    seed = _det(det_id="s", x=0.0, y=0.0, reasons=["legend_zone"])
    near = _det(det_id="n", x=1.3, y=0.0, reasons=[])
    chained = _det(det_id="c", x=3.5, y=0.0, reasons=[])
    outside_cell = _det(det_id="p", x=4.0, y=0.0, reasons=[])
    _expand_legend_zone_neighbors([seed, near, chained, outside_cell])
    assert "legend_zone" in near.reasons
    assert "legend_zone" not in chained.reasons
    assert "legend_zone" not in outside_cell.reasons