"""Scan DWG/DXF block definitions for office library import (no INSERT required)."""
from __future__ import annotations

import json
import shutil
import sys
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import ezdxf

from .blocks import dynamic_true_name, is_xref_block, resolve_block_name
from .convert import convert_dwg_to_dxf
from .detections import _attdef_tags, block_geometry_hash
from .doc_context import DocContext
_SKIP_BLOCK_NAMES = frozenset({"*Model_Space", "*Paper_Space", "*MODEL_SPACE", "*PAPER_SPACE"})


@dataclass
class LibraryImportProposal:
    file_id: str
    block_name: str
    signature: str
    signature_kind: str
    geometry_hash: str
    label: str
    attr_tags: list[str]
    attr_preview: str | None = None
    resolution_kind: str = "plain"


def _signature_for_block(block_name: str) -> str:
    name = block_name.strip() or "unknown"
    return f"block:{name.lower()}"


def _label_for_block(block_name: str, attr_tags: list[str], attr_preview: str | None) -> str:
    if attr_preview and attr_preview.strip():
        return attr_preview.strip()
    if attr_tags:
        return f"{block_name} ({', '.join(attr_tags[:3])})"
    return block_name


def _iter_user_blocks(doc: ezdxf.document.Drawing) -> list[str]:
    names: list[str] = []
    for block in doc.blocks:
        try:
            name = block.name
        except Exception:
            continue
        if not name or name in _SKIP_BLOCK_NAMES:
            continue
        if name.startswith("$") or name.startswith("_"):
            continue
        names.append(name)
    return names


def _resolve_display_name(doc: ezdxf.document.Drawing, block_name: str) -> tuple[str, str]:
    if is_xref_block(doc, block_name):
        return block_name, "xref"
    tn, how = dynamic_true_name(doc, block_name)
    if how in {"dynamic-true-name", "wrapper"}:
        return tn, how
    resolved, kind, _ = resolve_block_name(doc, block_name)
    if kind == "anonymous" and resolved.startswith("block:*geom:"):
        return block_name, kind
    return resolved if resolved and not resolved.startswith("block:*geom:") else block_name, kind


def _attr_preview_from_block(doc: ezdxf.document.Drawing, block_name: str) -> tuple[list[str], str | None]:
    tags = sorted(_attdef_tags(doc, block_name))
    if not tags:
        return [], None
    preview = ", ".join(tags[:6])
    return tags, preview


def scan_document(doc: ezdxf.document.Drawing, file_id: str, *, geom_ctx: DocContext | None = None) -> list[LibraryImportProposal]:
    """One proposed row per block definition; INSERT instances do not add duplicates."""
    if geom_ctx is None:
        raise ValueError("geom_ctx required")
    seen_signatures: set[str] = set()
    out: list[LibraryImportProposal] = []

    for block_name in _iter_user_blocks(doc):
        if is_xref_block(doc, block_name):
            continue
        display_name, resolution_kind = _resolve_display_name(doc, block_name)
        signature = _signature_for_block(display_name)
        if signature in seen_signatures:
            continue
        geometry_hash = block_geometry_hash(geom_ctx, block_name)
        if not geometry_hash or len(geometry_hash) < 8:
            continue
        attr_tags, attr_preview = _attr_preview_from_block(doc, block_name)
        seen_signatures.add(signature)
        out.append(
            LibraryImportProposal(
                file_id=file_id,
                block_name=display_name,
                signature=signature,
                signature_kind="dwg-block",
                geometry_hash=geometry_hash,
                label=_label_for_block(display_name, attr_tags, attr_preview),
                attr_tags=attr_tags,
                attr_preview=attr_preview,
                resolution_kind=resolution_kind,
            )
        )
    return out


def _load_dxf_path(path: Path) -> ezdxf.document.Drawing:
    return ezdxf.readfile(path)


def scan_path(path: Path, file_id: str, *, kind: str = "dxf") -> list[LibraryImportProposal]:
    work = path
    temp_dir: Path | None = None
    try:
        if kind == "dwg":
            temp_dir = Path(tempfile.mkdtemp(prefix="libimp_"))
            result = convert_dwg_to_dxf(str(path), out_dir=str(temp_dir))
            work = Path(result.dxf_path)
        doc = _load_dxf_path(work)
        ctx = DocContext(str(work))
        return scan_document(doc, file_id, geom_ctx=ctx)
    finally:
        if temp_dir is not None:
            shutil.rmtree(temp_dir, ignore_errors=True)


def proposals_to_jsonable(rows: list[LibraryImportProposal]) -> list[dict[str, Any]]:
    return [asdict(r) for r in rows]


def scan_paths_batch(items: list[tuple[str, str, str]]) -> list[LibraryImportProposal]:
    """items: (file_id, kind, absolute_path)."""
    merged: list[LibraryImportProposal] = []
    seen: set[str] = set()
    for file_id, kind, path_str in items:
        for row in scan_path(Path(path_str), file_id, kind=kind):
            key = row.signature
            if key in seen:
                continue
            seen.add(key)
            merged.append(row)
    return merged


def _cli() -> int:
    raw = sys.stdin.read()
    if not raw.strip():
        print("[]")
        return 0
    payload = json.loads(raw)
    items = payload.get("files") or []
    batch: list[tuple[str, str, str]] = []
    for item in items:
        file_id = str(item.get("fileId") or "")
        kind = str(item.get("kind") or "dxf")
        path = str(item.get("path") or "")
        if file_id and path:
            batch.append((file_id, kind, path))
    rows = scan_paths_batch(batch)
    sys.stdout.write(json.dumps(proposals_to_jsonable(rows)))
    return 0


if __name__ == "__main__":
    raise SystemExit(_cli())