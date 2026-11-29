"""Ambiguous catalog families. Suggestions only — skip when a library match carries geometry."""
from __future__ import annotations

AMBIGUOUS_GROUPS: list[frozenset[str]] = [
    frozenset({"light.recessed", "light.downlight", "light.surface"}),
    frozenset({"control.switch.single", "control.switch.two_way"}),
    frozenset({"power.socket.single", "power.socket.double", "power.socket.triple"}),
]


def skip_ambiguous_for_library_match(det: object) -> bool:
    """True only for a library classification that already has a type and a geometry hash.

    Python cannot evaluate the TypeScript eligibility gate. Legend and name suggestions
    still use AMBIGUOUS_GROUPS.
    """
    classified_by = getattr(det, "classifiedBy", None)
    type_key = getattr(det, "typeKey", None)
    geometry_hash = getattr(det, "geometryHash", None)
    if classified_by != "library":
        return False
    if not type_key:
        return False
    if geometry_hash is None or not str(geometry_hash).strip():
        return False
    return True
