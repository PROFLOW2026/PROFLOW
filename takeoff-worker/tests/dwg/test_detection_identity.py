"""Wave 1 detection identity: inner leaves, paper space, attr/dynamic presence."""
from __future__ import annotations

from pathlib import Path

import ezdxf

from takeoff_worker.dwg_engine import DwgEngine
from takeoff_worker.models import JobOptions


def test_multi_accessory_inner_leaf_count(tmp_path: Path):
    doc = ezdxf.new("R2010", setup=True)
    doc.layers.add("S-SW")
    doc.layers.add("S-LIGHT")
    doc.blocks.new("SW1").add_circle((0, 0), 1)
    doc.blocks.new("LAMP1").add_circle((0, 0), 1)
    multi = doc.blocks.new("MULTI")
    multi.add_blockref("SW1", (0, 0))
    multi.add_blockref("LAMP1", (3, 0))
    doc.modelspace().add_blockref("MULTI", (10, 10), dxfattribs={"layer": "S-SW"})
    p = tmp_path / "multi.dxf"
    doc.saveas(p)
    out = DwgEngine().analyze(
        str(p),
        "f",
        kind="dxf",
        xref_paths={},
        options=JobOptions(renderPreview=False),
        library=[],
    )
    det = next(d for d in out.detections if d.blockName == "MULTI")
    assert det.innerLeafCount == 2
    assert "multi_accessory_unresolved" in det.reasons
    assert det.attrPresence == "not_applicable"


def test_plain_block_attr_not_applicable(tmp_path: Path):
    doc = ezdxf.new("R2010", setup=True)
    doc.layers.add("S-LIGHT")
    doc.blocks.new("T1").add_circle((0, 0), 1)
    doc.modelspace().add_blockref("T1", (0, 0), dxfattribs={"layer": "S-LIGHT"})
    p = tmp_path / "plain.dxf"
    doc.saveas(p)
    out = DwgEngine().analyze(str(p), "f", kind="dxf", xref_paths={}, options=JobOptions(renderPreview=False), library=[])
    det = out.detections[0]
    assert det.attrPresence == "not_applicable"
    assert det.dynamicPresence == "not_applicable"
    assert det.attrFingerprint is None


def test_dynamic_unresolved_dynamic_presence_unreadable(tmp_path: Path):
    doc = ezdxf.new("R2010", setup=True)
    doc.layers.add("S-SW")
    anon = doc.blocks.new("*U77")
    anon.add_circle((0, 0), 1)
    doc.modelspace().add_blockref("*U77", (5, 5), dxfattribs={"layer": "S-SW"})
    p = tmp_path / "dyn.dxf"
    doc.saveas(p)
    out = DwgEngine().analyze(str(p), "f", kind="dxf", xref_paths={}, options=JobOptions(renderPreview=False), library=[])
    det = next(d for d in out.detections if d.blockName == "*U77")
    assert det.dynamicPresence == "unreadable"


def test_paper_space_insert_kept_and_tagged(tmp_path: Path):
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"] = 4
    doc.layers.add("S-LIGHT")
    doc.blocks.new("P1").add_circle((0, 0), 2)
    msp = doc.modelspace()
    msp.add_blockref("P1", (1000, 1000), dxfattribs={"layer": "S-LIGHT"})
    lay = doc.layouts.new("PlanPaper")
    lay.add_viewport(
        center=(150, 100),
        size=(200, 150),
        view_center_point=(0, 0),
        view_height=20,
        status=1,
    )
    lay.add_blockref("P1", (50, 50), dxfattribs={"layer": "S-LIGHT"})
    p = tmp_path / "paper.dxf"
    doc.saveas(p)
    out = DwgEngine().analyze(
        str(p),
        "f",
        kind="dxf",
        xref_paths={},
        options=JobOptions(renderPreview=False),
        library=[],
        sheet_keys={"layout:PlanPaper"},
    )
    paper = [d for d in out.detections if d.paperSpace]
    assert len(paper) == 1
    assert paper[0].reasons.count("paper_space_insert") == 1
    assert "paper" in getattr(out, "sourcesScanned", [])


def test_dxf_conversion_integrity_ok(tmp_path: Path):
    doc = ezdxf.new("R2010", setup=True)
    doc.layers.add("S-LIGHT")
    doc.blocks.new("T1").add_circle((0, 0), 1)
    doc.modelspace().add_blockref("T1", (0, 0), dxfattribs={"layer": "S-LIGHT"})
    p = tmp_path / "ok.dxf"
    doc.saveas(p)
    out = DwgEngine().analyze(str(p), "f", kind="dxf", xref_paths={}, options=JobOptions(renderPreview=False), library=[])
    assert getattr(out, "conversionIntegrity", None) == "ok"
    assert getattr(out, "conversionDropCount", "unset") is None
    assert "model" in getattr(out, "sourcesScanned", [])