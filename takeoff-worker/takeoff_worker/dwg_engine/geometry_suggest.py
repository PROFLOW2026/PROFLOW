"""Geometry suggestions. They never assign a type.

An exact hash is offered only after every library meaning of that hash is collected.
Similarity uses ``segments_match`` plus a segment-count gate. A score of 0.82 alone
is not a suggestion, because that score can match one symbol to several trades.
"""
from __future__ import annotations

from collections import defaultdict

from ..models import GeometryCandidate, SymbolLibraryEntry, WorkerDetection
from .geometry import segments_match

SIMILAR_BAND = 0.82
SIMILAR_ACCEPT = 0.92
SEGMENT_RATIO = 0.85


def suggest_similar(
    drawing: list[tuple[int, int, int, int]],
    templates: list[tuple[SymbolLibraryEntry, list[tuple[int, int, int, int]]]],
) -> tuple[str, list[GeometryCandidate]] | None:
    """Return a suggestion reason and candidates, or nothing when the evidence is mixed."""
    if not drawing:
        return None
    scored: list[tuple[float, SymbolLibraryEntry]] = []
    for entry, template in templates:
        if not template:
            continue
        ratio = min(len(drawing), len(template)) / max(len(drawing), len(template))
        if ratio < SEGMENT_RATIO:
            continue
        score = segments_match(drawing, template)
        if score >= SIMILAR_BAND:
            scored.append((score, entry))
    if not scored:
        return None
    best = max(score for score, _entry in scored)
    if best < SIMILAR_ACCEPT:
        return None
    types_in_band = {entry.typeKey for score, entry in scored}
    if len(types_in_band) != 1:
        return (
            "geometry_similar_conflict",
            [
                GeometryCandidate(signature=entry.signature, typeKey=entry.typeKey, score=round(score, 3))
                for score, entry in scored
            ],
        )
    winner = [(score, entry) for score, entry in scored if score >= SIMILAR_ACCEPT]
    if not winner:
        return None
    return (
        "geometry_similar_candidate",
        [
            GeometryCandidate(signature=entry.signature, typeKey=entry.typeKey, score=round(score, 3))
            for score, entry in winner
        ],
    )


def annotate_exact_hash_suggestions(
    detections: list[WorkerDetection],
    library: list[SymbolLibraryEntry],
    legend_geometry: dict | None = None,
) -> None:
    rows: list[SymbolLibraryEntry] = []
    seen: set[str] = set()
    for entry in library:
        if entry.id in seen or entry.signatureKind != "dwg-block":
            continue
        seen.add(entry.id)
        if len((entry.geometryHash or "").strip()) < 8 or not entry.typeKey:
            continue
        rows.append(entry)
    by_hash: dict[str, list[SymbolLibraryEntry]] = defaultdict(list)
    names = {entry.signature.lower() for entry in rows}
    for entry in rows:
        by_hash[(entry.geometryHash or "").strip()].append(entry)

    for detection in detections:
        if detection.typeKey or detection.classifiedBy in ("library", "legend_text"):
            continue
        if "legend_zone" in detection.reasons or "drawing_noise" in detection.reasons:
            continue
        digest = (detection.geometryHash or "").strip()
        if len(digest) < 8 or detection.signature.lower() in names:
            continue
        same = by_hash.get(digest, [])
        if not same:
            continue
        types = {entry.typeKey for entry in same}
        legend_hit = (legend_geometry or {}).get(digest)
        legend_type = legend_hit[0] if isinstance(legend_hit, tuple) and legend_hit else None
        contradicted = bool(legend_type) and legend_type not in types
        reason = "geometry_same_candidate" if len(types) == 1 and not contradicted else "geometry_same_conflict"
        if reason not in detection.reasons:
            detection.reasons.append(reason)
        detection.geometryCandidates = [
            GeometryCandidate(signature=entry.signature, typeKey=entry.typeKey, score=1.0) for entry in same
        ]
        if contradicted and legend_type:
            detection.geometryCandidates.append(
                GeometryCandidate(signature="legend", typeKey=legend_type, score=1.0)
            )
