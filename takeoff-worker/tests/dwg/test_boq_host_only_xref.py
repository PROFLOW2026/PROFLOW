"""BOQ counts host INSERTs only. Architectural XREF geometry is never counted."""
from __future__ import annotations

from pathlib import Path

import ezdxf

from takeoff_worker.dwg_engine import DwgEngine
from takeoff_worker.models import JobOptions


def _analyze(host: Path, xref_paths: dict[str, str], *, fetch=None):
    return DwgEngine().analyze(
        str(host),
        "host-1",
        kind="dxf",
        xref_paths=xref_paths,
        options=JobOptions(renderPreview=False, resolveXrefByAnchor=True),
        library=[],
        xref_fetch=fetch,
    )


def _socket_block(doc, name: str = "T1"):
    blk = doc.blocks.new(name)
    blk.add_circle((0, 0), 2)
    return blk


def test_host_socket_counted_architectural_xref_ignored(tmp_path: Path):
    xref = ezdxf.new("R2010", setup=True)
    xref.layers.add("S-LIGHT")
    _socket_block(xref)
    xref.modelspace().add_blockref("T1", (500, 500), dxfattribs={"layer": "S-LIGHT"})
    xref_path = tmp_path / "arch.dxf"
    xref.saveas(xref_path)

    nested = ezdxf.new("R2010", setup=True)
    nested.layers.add("S-LIGHT")
    _socket_block(nested)
    nested.modelspace().add_blockref("T1", (700, 700), dxfattribs={"layer": "S-LIGHT"})
    nested_path = tmp_path / "nested-arch.dxf"
    nested.saveas(nested_path)
    child = nested.blocks.new("ARCH_CHILD", dxfattribs={"flags": 4})
    child.block.dxf.xref_path = "arch.dxf"
    nested.modelspace().add_blockref("ARCH_CHILD", (0, 0), dxfattribs={"layer": "S-LIGHT"})
    nested.saveas(nested_path)

    host = ezdxf.new("R2010", setup=True)
    host.layers.add("S-LIGHT")
    _socket_block(host)
    host.modelspace().add_blockref("T1", (10, 20), dxfattribs={"layer": "S-LIGHT"})
    xref_blk = host.blocks.new("ARCH_PLAN", dxfattribs={"flags": 4})
    xref_blk.block.dxf.xref_path = "nested-arch.dxf"
    host.modelspace().add_blockref("ARCH_PLAN", (0, 0), dxfattribs={"layer": "S-LIGHT"})
    host_path = tmp_path / "host.dxf"
    host.saveas(host_path)

    fetches: list[tuple[str, str, str]] = []

    def fetch(name: str, saved_path: str, anchor: str):
        fetches.append((name, saved_path, anchor))
        if saved_path.endswith("nested-arch.dxf") or name == "ARCH_PLAN":
            return str(nested_path), nested_path.stat().st_size, "nested"
        if saved_path.endswith("arch.dxf") or name == "ARCH_CHILD":
            return str(xref_path), xref_path.stat().st_size, "arch"
        return None

    out = _analyze(
        host_path,
        {"ARCH_PLAN": str(nested_path), "ARCH_CHILD": str(xref_path)},
        fetch=fetch,
    )
    sockets = [d for d in out.detections if d.blockName == "T1"]
    assert len(sockets) == 1, [(d.blockName, round(d.x, 1), round(d.y, 1)) for d in out.detections]
    assert fetches == []
    assert out.stats.get("xref_files_loaded") == 0
    assert out.stats.get("boq_external_xref") == 0
    assert any(w.code == "boq_host_file_only" for w in out.warnings)
    assert not any(w.code == "xref_missing" for w in out.warnings)
    for sheet in out.sheets:
        assert sheet.xrefsMissing == []
        assert sheet.analyzed == "full"
        assert any(ref.name == "ARCH_PLAN" and ref.loaded is False for ref in (sheet.xrefRefs or []))


def test_nested_internal_block_is_not_treated_as_xref(tmp_path: Path):
    doc = ezdxf.new("R2010", setup=True)
    doc.layers.add("S-LIGHT")
    inner = doc.blocks.new("INNER")
    inner.add_circle((0, 0), 1)
    outer = doc.blocks.new("OUTER")
    outer.add_blockref("INNER", (2, 0))
    doc.modelspace().add_blockref("OUTER", (40, 10), dxfattribs={"layer": "S-LIGHT"})
    path = tmp_path / "nested-host.dxf"
    doc.saveas(path)
    out = _analyze(path, {})
    assert any(d.blockName == "OUTER" for d in out.detections)
    assert not any(w.code == "xref_missing" for w in out.warnings)
