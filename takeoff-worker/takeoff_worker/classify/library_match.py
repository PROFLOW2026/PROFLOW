"""Planner-library lookup. DWG matches require geometryHash equality when a hash is stored."""
from __future__ import annotations

from ..models import SymbolLibraryEntry, WorkerDetection
from .legend_conflict import legend_key_signature


def planner_library_index(library: list[SymbolLibraryEntry]) -> dict[tuple[str, str], SymbolLibraryEntry]:
    out: dict[tuple[str, str], SymbolLibraryEntry] = {}
    for e in library:
        out[(e.signatureKind, e.signature)] = e
        out[(e.signatureKind, e.signature.lower())] = e
    return out


def resolve_library_hit(
    d: WorkerDetection,
    lib: dict[tuple[str, str], SymbolLibraryEntry],
) -> SymbolLibraryEntry | None:
    lib_hit = lib.get((d.signatureKind, d.signature)) or lib.get((d.signatureKind, d.signature.lower()))
    if lib_hit is not None and d.signatureKind == "dwg-block":
        stored_hash = (lib_hit.geometryHash or "").strip()
        current_hash = (d.geometryHash or "").strip()
        if not stored_hash or stored_hash != current_hash:
            lib_hit = None
    if lib_hit is None and d.signatureKind == "dwg-block":
        current_hash = (d.geometryHash or "").strip()
        seen: set[str] = set()
        matches: list[SymbolLibraryEntry] = []
        for entry in lib.values():
            if entry.id in seen:
                continue
            seen.add(entry.id)
            aliases = {alias.strip().lower() for alias in (entry.aliases or []) if alias and alias.strip()}
            if d.signature.lower() not in aliases:
                continue
            stored_hash = (entry.geometryHash or "").strip()
            if stored_hash and current_hash and stored_hash == current_hash:
                matches.append(entry)
        meanings = {entry.typeKey for entry in matches}
        if len(meanings) == 1 and matches:
            lib_hit = matches[0]
    if lib_hit is None and d.legendKey:
        legend_sig = legend_key_signature(d.legendKey)
        lib_hit = lib.get(("legend-key", legend_sig)) or lib.get(("legend-key", legend_sig.lower()))
    return lib_hit
