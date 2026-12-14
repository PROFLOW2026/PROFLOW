"""Legend text → catalog typeKey. A block name is never a type by itself."""
from __future__ import annotations

import hashlib

import re

from ..classify.legend_map import (
    apply_continuation_type,
    continuation_attribute,
    is_legend_continuation,
    is_socket_bank,
    match_legend_text,
)
from ..classify.text_norm import normalize_legend_text
from ..models import CatalogType

_CONF = ("high", "medium", "low", "none")


def legend_match_text(row: dict) -> str:
    """Same order as the pipeline legend matcher: keyboard Hebrew is decoded once here.

    ``match_legend_text`` normalizes again, which restores logical Hebrew token order.
    """
    raw = str(row.get("rawText") or "")
    decoded = str(row.get("decodedText") or "")
    by = row.get("decodedBy")
    if by == "none":
        by = None
    if by == "dwg_kbd" and raw:
        return normalize_legend_text(raw, decoded_by="dwg_kbd")
    if decoded:
        return normalize_legend_text(decoded, decoded_by=by)
    if raw:
        return normalize_legend_text(raw, decoded_by=by)
    return ""


_NOTE_MARKERS = ("בקומות", "גישור", "מעבר")
_DEVICE_NOUN = re.compile(
    r"שקע|בית\s*תקע|מפסק|מפסח|לחצן|נקוד(?:ה|ת)?\s*(?:מאור|תאור|חשמל|טלפון|תקשורת|כח|כוח)|"
    r"נקודה\s+ל|גוף(?:\s*תאור)?|ג[\"״']?ת\b|תאורת|חיישן|פעמון|מאור|חירום|תריס|פנדל|"
    r"לוח|ממסר|מנתק|מאריך|קופס|גלאי|מאוורר|שנאי|ממיר|דוד|טלוויזיה|טלויזיה|טל[\"״']?כ|רשת|מטען"
)
_LINEAR_WORD = re.compile(r"כבל|מוליך|תעלה|צנרת|מגש|שרוול")
_INSTRUCTION_PREFIX = re.compile(r"^(?:מיקום סופי|במידה\s*ו|הכנה\s+ל|גובה אותיות|יש להתקין|לפי תוכנית|עפ[\"״']י תוכנית)")
_SITE_WORK = re.compile(r"ריתוך|הארקת\s*יסוד|טבעת\s*הארק|פס\s*הארק|שו[וו]ה\s*פוטנציאל")


def _row_kind(text: str) -> str:
    folded = " ".join((text or "").split())
    if not folded:
        return "note"
    if _INSTRUCTION_PREFIX.search(folded):
        return "note"
    if _SITE_WORK.search(folded):
        return "site_work"
    if _DEVICE_NOUN.search(folded):
        return "device"
    if _LINEAR_WORD.search(folded):
        return "linear"
    if any(marker in folded.casefold() for marker in _NOTE_MARKERS):
        return "note"
    return "device"


def legend_row_is_description(row: dict, catalog: list[CatalogType]) -> bool:
    """A legend row names the symbol. A floor note, a cable note, or a circuit label does not."""
    text = legend_match_text(row)
    if not text.strip():
        return False
    if _row_kind(text) != "device":
        return False
    return match_legend_text(text, catalog) is not None


def _is_note(row: dict) -> bool:
    return _row_kind(legend_match_text(row)) == "note"


def accepted_legend_rows(rows: list[dict], catalog: list[CatalogType]) -> list[dict]:
    """A symbol description is kept even when the catalog has no type for it.

    A floor note, a cable note, or a jumper note is not a legend row.
    """
    del catalog
    kept: list[dict] = []
    for row in rows:
        text = str(row.get("decodedText") or row.get("rawText") or "").strip()
        if not text or _is_note(row):
            continue
        kept.append(row)
    return kept


def make_legend_row_id(file_id: str, signature: str, x: float, y: float, text: str) -> str:
    """Stable per-row identity. Never equal to the block signature alone."""
    blob = f"{file_id}|{signature}|{round(float(x), 1)}|{round(float(y), 1)}|{text.strip()}"
    return "row:" + hashlib.sha1(blob.encode("utf-8", errors="replace")).hexdigest()[:16]


def _description_groups(
    rows: list[dict],
    catalog: list[CatalogType],
) -> dict[str, list[tuple[dict, object]]]:
    grouped: dict[str, list[tuple[dict, object]]] = {}
    for row in rows:
        if row.get("continuation"):
            continue
        text = legend_match_text(row)
        if not text.strip():
            continue
        sig = str(row.get("signature") or "")
        if not sig:
            continue
        grouped.setdefault(sig, []).append((row, match_legend_text(text, catalog)))
    return grouped


def uncertain_block_signatures(rows: list[dict], catalog: list[CatalogType]) -> set[str]:
    """Several description rows on one block, without one agreed catalog type."""
    out: set[str] = set()
    for sig, items in _description_groups(rows, catalog).items():
        if len(items) < 2:
            continue
        keys = {match.type_key for _, match in items if match is not None and getattr(match, "type_key", None)}
        if len(keys) <= 1:
            continue
        out.add(sig)
        out.add(sig.lower())
    return out


def type_map_from_legend_rows(
    rows: list[dict],
    catalog: list[CatalogType],
) -> dict[str, tuple[str, str]]:
    """signature → (typeKey, confidence). Conflicting or uncertain texts stay unmapped."""
    uncertain = uncertain_block_signatures(rows, catalog)
    grouped: dict[str, list] = {}
    by_sig: dict[str, dict] = {}
    for row in rows:
        sig = str(row.get("signature") or "")
        if sig:
            by_sig.setdefault(sig, row)
        if row.get("continuation") or is_legend_continuation(legend_match_text(row)):
            continue
        text = legend_match_text(row)
        if not text.strip():
            continue
        match = match_legend_text(text, catalog)
        if match is None or not match.type_key:
            continue
        if not sig or sig in uncertain or sig.lower() in uncertain:
            continue
        grouped.setdefault(sig, []).append(match)

    out: dict[str, tuple[str, str]] = {}
    for sig, matches in grouped.items():
        keys = {m.type_key for m in matches}
        if len(keys) != 1:
            continue
        best = max(matches, key=lambda m: m.score)
        conf = best.confidence if best.confidence in _CONF else "low"
        if any(m.ambiguous for m in matches):
            conf = "low"
        if conf == "none":
            continue
        out[sig] = (best.type_key, conf)
        out[sig.lower()] = (best.type_key, conf)

    for row in rows:
        if not (row.get("continuation") or is_legend_continuation(legend_match_text(row))):
            continue
        sig = str(row.get("signature") or "")
        if not sig or sig in out or sig in uncertain or sig.lower() in uncertain:
            continue
        source_sig = str(row.get("continuesFrom") or "")
        source = out.get(source_sig) or out.get(source_sig.lower())
        if source is None:
            continue
        inherited = apply_continuation_type(source[0], continuation_attribute(legend_match_text(row)))
        if not inherited:
            continue
        out[sig] = (inherited, source[1])
        out[sig.lower()] = (inherited, source[1])
    return out


def legend_geometry_type_map(
    rows: list[dict],
    catalog: list[CatalogType],
) -> dict[str, tuple[str, str]]:
    """Hash → type only when every device legend row of that hash agrees on one type.

    A linear description is not copied onto counted inserts. Two meanings stay unmapped.
    """
    by_name = type_map_from_legend_rows(rows, catalog)
    meanings: dict[str, set[str]] = {}
    confidence: dict[str, str] = {}
    for row in rows:
        digest = str(row.get("geometryHash") or "").strip()
        signature = str(row.get("signature") or "")
        if len(digest) < 8 or not signature:
            continue
        if _row_kind(legend_match_text(row)) == "linear":
            continue
        mapped = by_name.get(signature) or by_name.get(signature.lower())
        if mapped is None:
            continue
        meanings.setdefault(digest, set()).add(mapped[0])
        confidence[digest] = mapped[1]
    return {
        digest: (next(iter(keys)), confidence[digest])
        for digest, keys in meanings.items()
        if len(keys) == 1
    }


def socket_bank_signatures(rows: list[dict]) -> set[str]:
    """Blocks whose legend is a socket bank. typeKey stays empty; quantity stays unknown.

    An explicit '4 שקעים' is recorded by ``stated_socket_count`` and is still not a
    guessed multiplier and not ``power.socket.single``.
    """
    out: set[str] = set()
    for row in rows:
        text = legend_match_text(row)
        if not text.strip() or not is_socket_bank(text):
            continue
        sig = str(row.get("signature") or "")
        if not sig:
            continue
        out.add(sig)
        out.add(sig.lower())
    return out
