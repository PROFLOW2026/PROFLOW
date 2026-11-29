"""Internal legend conflicts: several DWG legend rows, disagreeing catalog types."""
from __future__ import annotations

import hashlib

from ..models import WorkerLegendEntry


def legend_key_signature(legend_key: str) -> str:
    """Same identity the app stores: legend: + first 16 hex chars of SHA1(utf-8 key)."""
    digest = hashlib.sha1(legend_key.strip().encode("utf-8", errors="replace")).hexdigest()[:16]
    return f"legend:{digest}"


def uncertain_legend_signatures(legend: list[WorkerLegendEntry]) -> set[str]:
    """Several DWG legend rows on one block, without one agreed catalog type."""
    grouped: dict[str, list[WorkerLegendEntry]] = {}
    for row in legend:
        if row.continuation or row.signatureKind != "dwg-block":
            continue
        if not str(row.decodedText or row.rawText or "").strip():
            continue
        sig = str(row.signature or "")
        if not sig:
            continue
        grouped.setdefault(sig, []).append(row)
    out: set[str] = set()
    for sig, items in grouped.items():
        if len(items) < 2:
            continue
        keys = {item.typeKey for item in items if item.typeKey}
        if len(keys) <= 1:
            continue
        out.add(sig)
        out.add(sig.lower())
    return out
