"""A non-electrical job must not use the electrical layer allow-list or catalog."""
from __future__ import annotations

from pathlib import Path

import ezdxf
import pytest

from takeoff_worker.classify.legend_map import match_legend_text
from takeoff_worker.data.catalog_loader import load_default_catalog
from takeoff_worker.dwg_engine.discipline import catalog_for_job, job_rules, resolve_worker_discipline
from takeoff_worker.dwg_engine.engine import DwgEngine
from takeoff_worker.dwg_engine.rules import LayerRules
from takeoff_worker.models import JobOptions


def _drawing(path: Path) -> None:
    doc = ezdxf.new("R2010")
    doc.layers.add("CUSTOM-ZONE")
    doc.layers.add("WALL")
    block = doc.blocks.new("DATA1")
    block.add_circle((0, 0), 2)
    space = doc.modelspace()
    space.add_blockref("DATA1", (10, 10), dxfattribs={"layer": "CUSTOM-ZONE"})
    space.add_blockref("DATA1", (30, 10), dxfattribs={"layer": "WALL"})
    title = doc.blocks.new("TITLEBLOCK")
    title.add_line((0, 0), (1, 0))
    space.add_blockref("TITLEBLOCK", (80, 10), dxfattribs={"layer": "CUSTOM-ZONE"})
    doc.saveas(path)


def _count(path: Path, discipline: str | None) -> int:
    options = JobOptions(renderPreview=False, dwgRenderPreview=False)
    if discipline is not None:
        options = JobOptions(renderPreview=False, dwgRenderPreview=False, discipline=discipline)
    out = DwgEngine().analyze(str(path), "f", kind="dxf", xref_paths={}, options=options, library=[])
    return len(out.detections)


def test_missing_discipline_stays_on_the_electrical_rules():
    base = LayerRules()
    assert job_rules(None, base) is base
    assert job_rules("electrical", base) is base
    assert resolve_worker_discipline(None) == "electrical"
    with pytest.raises(Exception) as unknown:
        resolve_worker_discipline("architecture")
    assert unknown.value.code == "discipline_unknown"
    assert resolve_worker_discipline("plumbing") == "plumbing"
    assert resolve_worker_discipline("fire_suppression") == "fire_suppression"
    assert resolve_worker_discipline("hvac") == "hvac"


def test_open_profile_counts_a_layer_the_electrical_allow_list_drops(tmp_path: Path):
    path = tmp_path / "comm.dxf"
    _drawing(path)
    electrical = _count(path, None)
    same = _count(path, "electrical")
    communications = _count(path, "communications")
    assert electrical == same
    assert communications > electrical
    rules = job_rules("communications", LayerRules())
    assert rules.is_symbol_layer("CUSTOM-ZONE") is True
    assert rules.is_symbol_layer("WALL") is False
    assert rules.is_symbol_layer("DOOR") is False
    assert LayerRules().is_symbol_layer("WALL") is False
    assert rules.is_excluded_block("TITLEBLOCK") is True


def test_communications_catalog_does_not_classify_an_electrical_socket():
    full = load_default_catalog()
    comm = catalog_for_job(full, "communications")
    security = catalog_for_job(full, "security_elv")
    fire = catalog_for_job(full, "fire_detection")
    assert match_legend_text("שקע יחיד", full) is not None
    assert match_legend_text("שקע יחיד", comm) is None
    assert match_legend_text("נקודת תקשורת", comm).type_key == "comm.data"
    assert match_legend_text("מצלמה", security).type_key == "lowv.cctv"
    assert match_legend_text("רמקול", security) is None
    assert match_legend_text("גלאי עשן", fire).type_key == "fire.smoke_detector"
    assert match_legend_text("ראש ספרינקלר", fire) is None
    assert any(item.key == "panel.comm_board" for item in comm)
    assert match_legend_text("שקע בזק", full).type_key == "comm.phone"
    assert match_legend_text("שקע חשמל", full).type_key != "comm.phone"
    assert match_legend_text("הארקה ארון בזק", full).type_key != "comm.phone"
    assert match_legend_text("צופר", full) is None
    assert match_legend_text("צופר", fire).type_key == "fire.siren"
    assert catalog_for_job(full, None) is full
