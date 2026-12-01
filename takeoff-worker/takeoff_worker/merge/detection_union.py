"""Deterministic union of duplicate WorkerDetection rows from explicit PDF↔DWG merge."""
from __future__ import annotations

from takeoff_worker.models import WorkerDetection

_EXCLUSIONS = {"legend_zone", "drawing_noise", "user_excluded"}


def detection_copy_key(row: WorkerDetection) -> tuple[str, str]:
    return (row.fileId, row.id)


def merge_detection_copies(left: WorkerDetection, right: WorkerDetection) -> WorkerDetection:
    a, b = (left, right) if (left.fileId, left.id, left.sheetKey) <= (right.fileId, right.id, right.sheetKey) else (right, left)
    reasons = list(dict.fromkeys([*a.reasons, *b.reasons]))
    types = [key for key in (a.typeKey, b.typeKey) if key]
    unique_types = list(dict.fromkeys(types))
    a_twin = bool(a.twinId)
    b_twin = bool(b.twinId)
    a_pdf = "pdf_only" in a.reasons
    b_pdf = "pdf_only" in b.reasons
    if len(unique_types) > 1 and "pdf_dwg_mismatch" not in reasons:
        reasons.append("pdf_dwg_mismatch")
    if (a_pdf != b_pdf or (a_twin != b_twin and (a_pdf or b_pdf))) and "pdf_dwg_mismatch" not in reasons:
        reasons.append("pdf_dwg_mismatch")
    excluded = any(reason in _EXCLUSIONS for reason in reasons)
    if (a_pdf or b_pdf) and (a_twin or b_twin or excluded):
        reasons = [reason for reason in reasons if reason != "pdf_only"]
    candidates = sorted(set((a.candidateSheetKeys or []) + (b.candidateSheetKeys or [])))
    legend_ids = list(dict.fromkeys((a.legendRowIds or []) + (b.legendRowIds or [])))
    return a.model_copy(
        update={
            "twinId": a.twinId or b.twinId,
            "candidateSheetKeys": candidates,
            "legendRowIds": legend_ids,
            "reasons": reasons,
            "typeKey": unique_types[0] if len(unique_types) == 1 else a.typeKey,
        }
    )


def absorb_detection(bucket: dict[tuple[str, str], WorkerDetection], row: WorkerDetection) -> None:
    key = detection_copy_key(row)
    prev = bucket.get(key)
    bucket[key] = merge_detection_copies(prev, row) if prev is not None else row
