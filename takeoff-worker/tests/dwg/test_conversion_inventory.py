"""DWG conversion inventory: export parity is measurable; coverage is not."""
from __future__ import annotations

from collections import Counter
from pathlib import Path

import ezdxf
import pytest

from takeoff_worker.dwg_engine import DwgEngine
from takeoff_worker.dwg_engine.convert import (
    compare_relevant_inventory,
    convert_dwg_to_dxf,
    find_dwgread,
    inventory_dxf,
    inventory_json_objects,
    resolve_dwg_conversion_integrity,
)
from takeoff_worker.dwg_engine.corpus_cache import ensure_dxf
from takeoff_worker.models import JobOptions

ROOT = Path(__file__).resolve().parents[3]
SYMBOL_PAIR = ROOT / "tmp-3096-el" / "symbol-pair.dwg"


def test_resolve_never_ok_for_dwg():
    assert (
        resolve_dwg_conversion_integrity(unstable_objects=0, conversion_drop_count=0, stale_attrib=False)
        == "unknown"
    )
    assert (
        resolve_dwg_conversion_integrity(unstable_objects=0, conversion_drop_count=None, stale_attrib=False)
        == "unknown"
    )


def test_resolve_lossy_on_unstable_drop_or_stale_attrib():
    assert resolve_dwg_conversion_integrity(unstable_objects=2, conversion_drop_count=0) == "lossy"
    assert resolve_dwg_conversion_integrity(unstable_objects=0, conversion_drop_count=3) == "lossy"
    assert (
        resolve_dwg_conversion_integrity(unstable_objects=0, conversion_drop_count=0, stale_attrib=True)
        == "lossy"
    )


def test_phantom_block_header_is_not_a_drop_and_missing_name_is():
    objects = [
        {"object": "BLOCK_HEADER", "name": "*Model_Space", "block_entity": [3, 1, 1, 1]},
        {"object": "BLOCK_HEADER", "name": "*", "block_entity": [3, 0, 0, 0]},
        {"object": "BLOCK_HEADER", "name": "LAMP1", "block_entity": [3, 1, 9, 9]},
        {"entity": "INSERT"},
        {"entity": "LINE"},
        {"entity": "ATTRIB"},
        {"entity": "ATTDEF"},
        {"entity": "LWPOLYLINE"},
    ]
    before_counts, before_names = inventory_json_objects(objects)
    assert before_names == Counter({"LAMP1": 1})
    assert before_counts["INSERT"] == 1
    assert before_counts["BLOCK"] == 1
    drop, missing = compare_relevant_inventory(
        before_counts,
        {"INSERT": 1, "LINE": 1, "ATTRIB": 1, "ATTDEF": 1, "LWPOLYLINE": 1, "POLYLINE": 0, "BLOCK": 0},
        before_names,
        Counter(),
    )
    assert missing == ("LAMP1",)
    assert drop == 1


def test_dxf_inventory_counts_block_geometry_and_insert(tmp_path: Path):
    doc = ezdxf.new("R2010")
    doc.blocks.new("LAMP1").add_line((0, 0), (1, 0))
    doc.modelspace().add_line((0, 0), (2, 0))
    doc.modelspace().add_blockref("LAMP1", (0, 0))
    path = tmp_path / "lamp.dxf"
    doc.saveas(path)
    counts, names = inventory_dxf(path)
    assert counts["LINE"] == 2
    assert counts["INSERT"] == 1
    assert names["LAMP1"] == 1
    assert "*Model_Space" not in names


@pytest.mark.skipif(not SYMBOL_PAIR.is_file() or find_dwgread() is None, reason="light DWG or dwgread missing")
def test_symbol_pair_export_parity_is_not_ok(tmp_path: Path):
    result = convert_dwg_to_dxf(str(SYMBOL_PAIR), out_dir=str(tmp_path))
    assert result.inventory_source == "libredwg_json"
    assert result.inventory_note == "same_decoder_not_coverage"
    assert result.conversion_drop_count == 0
    assert result.unstable_objects > 0
    assert result.inventory_before is not None and result.inventory_after is not None
    assert result.inventory_before["INSERT"] == result.inventory_after["INSERT"] == 2
    assert result.inventory_before["LWPOLYLINE"] == result.inventory_after["LWPOLYLINE"]
    integrity = resolve_dwg_conversion_integrity(
        unstable_objects=result.unstable_objects,
        conversion_drop_count=result.conversion_drop_count,
        stale_attrib=result.stale_attrib,
    )
    assert integrity == "lossy"
    assert integrity != "ok"


@pytest.mark.skipif(not SYMBOL_PAIR.is_file() or find_dwgread() is None, reason="light DWG or dwgread missing")
def test_engine_symbol_pair_stays_lossy_with_measured_drop():
    out = DwgEngine().analyze(
        str(SYMBOL_PAIR),
        "f",
        kind="dwg",
        xref_paths={},
        options=JobOptions(renderPreview=False),
        library=[],
    )
    assert out.conversionIntegrity == "lossy"
    assert out.conversionDropCount == 0
    assert out.stats.get("dwg_before_insert") == 2.0
    assert out.stats.get("dwg_after_insert") == 2.0
    assert out.stats.get("dwg_conversion_drop_count") == 0.0
    assert any(w.code == "dwg_unstable_objects" for w in out.warnings)
    assert not any(w.code == "conversion_integrity_unknown" for w in out.warnings)


@pytest.mark.skipif(not SYMBOL_PAIR.is_file() or find_dwgread() is None, reason="light DWG or dwgread missing")
def test_cache_stores_inventory_and_old_meta_is_remeasured(tmp_path: Path):
    cache = tmp_path / "cache"
    dxf, first, hit = ensure_dxf(SYMBOL_PAIR, cache=cache)
    assert hit is False
    assert first is not None
    assert first.inventory_source == "libredwg_json"
    meta_path = next(cache.glob("*.meta.json"))
    stored = meta_path.read_text(encoding="utf-8")
    assert "inventory_schema" in stored
    assert "conversion_drop_count" in stored
    dxf2, second, hit2 = ensure_dxf(SYMBOL_PAIR, cache=cache)
    assert hit2 is True
    assert second is not None
    assert second.conversion_drop_count == first.conversion_drop_count
    assert Path(dxf2) == Path(dxf)

    meta_path.write_text('{"unstable_objects": 2, "stderr_tail": "", "convert_secs": 0}\n', encoding="utf-8")
    _, third, hit3 = ensure_dxf(SYMBOL_PAIR, cache=cache)
    assert hit3 is True
    assert third is not None
    assert third.inventory_source == "libredwg_json"
    assert "inventory_schema" in meta_path.read_text(encoding="utf-8")
