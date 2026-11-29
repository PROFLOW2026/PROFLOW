from pathlib import Path

import ezdxf
import pytest

from takeoff_worker.dwg_engine.library_import import scan_path, scan_paths_batch


def _write_def_only(tmp_path: Path, name: str = "LIBSYM") -> Path:
    p = tmp_path / "defs_only.dxf"
    doc = ezdxf.new("R2010", setup=True)
    b = doc.blocks.new(name)
    b.add_circle((0, 0), 1.5)
    b.add_attdef("TAG", (0, 0), text="VAL")
    doc.saveas(p)
    return p


def _write_def_and_insert(tmp_path: Path, name: str = "LIBSYM") -> Path:
    p = tmp_path / "def_and_insert.dxf"
    doc = ezdxf.new("R2010", setup=True)
    doc.layers.add("S-LIGHT")
    b = doc.blocks.new(name)
    b.add_circle((0, 0), 1.5)
    doc.modelspace().add_blockref(name, (10, 10), dxfattribs={"layer": "S-LIGHT"})
    doc.saveas(p)
    return p


def test_block_def_without_inserts_yields_proposal(tmp_path: Path):
    path = _write_def_only(tmp_path)
    rows = scan_path(path, "f-def", kind="dxf")
    assert len(rows) == 1
    assert rows[0].signature == "block:libsym"
    assert rows[0].geometry_hash.startswith("block:*geom:")
    assert rows[0].attr_tags == ["TAG"]


def test_insert_of_same_block_not_duplicate(tmp_path: Path):
    path = _write_def_and_insert(tmp_path)
    rows = scan_path(path, "f-both", kind="dxf")
    assert len(rows) == 1
    assert rows[0].signature == "block:libsym"


def _tmp3096(repo: Path) -> tuple[Path, Path] | None:
    dwg = repo / "tmp-3096-el" / "symbol-pair.dwg"
    dxf = repo / "tmp-3096-el" / "symbol.dxf"
    if not dwg.is_file() or not dxf.is_file():
        return None
    return dwg, dxf


def test_scan_dxf_symbol_fixture():
    repo = Path(__file__).resolve().parents[3]
    pair = _tmp3096(repo)
    if pair is None:
        pytest.skip("tmp-3096-el/symbol.dxf fixture is not on disk")
    _dwg, dxf = pair
    rows = scan_path(dxf, "f-dxf", kind="dxf")
    assert len(rows) == 1
    assert rows[0].signature == "block:t1"
    assert rows[0].block_name == "T1"
    assert rows[0].geometry_hash.startswith("block:*geom:")


def test_scan_dwg_uses_keyword_out_dir_not_positional_arity():
    """symbol-pair.dwg used to raise: convert_dwg_to_dxf() takes 1 positional argument but 3 were given."""
    repo = Path(__file__).resolve().parents[3]
    pair = _tmp3096(repo)
    if pair is None:
        pytest.skip("tmp-3096-el/symbol-pair.dwg fixture is not on disk")
    dwg, dxf = pair
    rows = scan_path(dwg, "f-dwg", kind="dwg")
    assert len(rows) == 1
    assert rows[0].signature == "block:t1"
    assert all(row.geometry_hash.startswith("block:*geom:") for row in rows)
    batch = scan_paths_batch(
        [
            ("f-dwg", "dwg", str(dwg)),
            ("f-dxf", "dxf", str(dxf)),
        ]
    )
    assert len(batch) == 1
    assert batch[0].signature == "block:t1"