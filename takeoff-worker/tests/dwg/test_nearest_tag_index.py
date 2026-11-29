"""Intra-file tag index must match the previous linear nearest_tag semantics."""
from __future__ import annotations

from pathlib import Path

import ezdxf

from takeoff_worker.dwg_engine.detections import nearest_tag
from takeoff_worker.dwg_engine.doc_context import DocContext


def _linear_nearest_tag(ctx: DocContext, x: float, y: float, max_dist: float = 1200.0) -> str | None:
    import math

    best = None
    best_d = max_dist
    for e in ctx.doc.modelspace():
        if e.dxftype() not in ("TEXT", "MTEXT", "ATTRIB"):
            continue
        try:
            if e.dxftype() == "ATTRIB":
                t = str(e.dxf.text or "").strip()
                if t:
                    return t
            px = e.dxf.insert.x
            py = e.dxf.insert.y
            d = math.hypot(px - x, py - y)
            if d < best_d:
                s = e.dxf.text if e.dxftype() == "TEXT" else e.text
                s = str(s or "").strip()
                if s and len(s) <= 16:
                    best, best_d = s, d
        except Exception:
            continue
    return best


def test_nearest_tag_index_matches_linear_scan(tmp_path: Path):
    doc = ezdxf.new("R2010", setup=True)
    msp = doc.modelspace()
    msp.add_text("NEAR", dxfattribs={"insert": (10, 10), "height": 2})
    msp.add_text("FARAWAY", dxfattribs={"insert": (5000, 5000), "height": 2})
    msp.add_text("TOOLONG_LABEL_HERE", dxfattribs={"insert": (11, 11), "height": 2})
    p = tmp_path / "tags.dxf"
    doc.saveas(p)
    ctx = DocContext(str(p))
    indexed = nearest_tag(ctx, 10, 10)
    linear = _linear_nearest_tag(ctx, 10, 10)
    assert indexed == linear == "NEAR"
    assert nearest_tag(ctx, 10, 10) == "NEAR"
    first, texts, scanned = ctx.tag_index()
    assert first is None
    assert scanned >= 2
    assert any(t[2] == "NEAR" for t in texts)
    assert all(len(t[2]) <= 16 for t in texts)


def test_nearest_tag_attrib_short_circuits_like_linear(tmp_path: Path):
    doc = ezdxf.new("R2010", setup=True)
    msp = doc.modelspace()
    msp.add_text("NEAR", dxfattribs={"insert": (10, 10), "height": 2})
    blk = doc.blocks.new("T")
    blk.add_attdef("TAG", (0, 0), dxfattribs={"height": 1})
    ins = msp.add_blockref("T", (0, 0))
    ins.add_attrib("TAG", "A1", (0, 0))
    p = tmp_path / "attrib.dxf"
    doc.saveas(p)
    ctx = DocContext(str(p))
    indexed = nearest_tag(ctx, 10, 10)
    linear = _linear_nearest_tag(ctx, 10, 10)
    assert indexed == linear
