"""Professional legend phrases: primary type vs attributes. No block-name maps."""
from __future__ import annotations

import json
from pathlib import Path

from takeoff_worker.classify.legend_map import (
    apply_continuation_type,
    continuation_attribute,
    match_legend_text,
)
from takeoff_worker.dwg_engine.legend_types import type_map_from_legend_rows
from takeoff_worker.data.catalog_loader import load_default_catalog

DUMP = Path(__file__).resolve().parents[3] / "docs/audits/3643-legend-identity-dump-2026-11-21.json"

# Diagnosis (Production 3643): wrong or missing type → expected after the matcher fix.
# None means stay for review. Counts are not an accuracy proof.
GOLD = (
    ('תאורת קיר עם כיסוי מוגן מים', "light.wall"),
    ("תאורה פנדל תלוי", "light.pendant"),
    ("פנדל", "light.pendant"),
    ("בית תקע כח ישר ללוח", "power.socket.dedicated"),
    ("בית תקע כח תלת פאזי", "power.socket.three_phase"),
    ("בית תקע בתקרה", "power.socket.single"),
    ('בית תקע לטלוויזיה', "comm.tv"),
    ('נקודת טל"כ', "comm.tv"),
    ('נקודת טל"כ בית תקע לטלוויזיה כולל כבל', "comm.tv"),
    ("נקודה לטלפון חוץ", "comm.phone"),
    ("נקודת רשת", "comm.data"),
    ("network", "comm.data"),
    ("בית תקע כח משולב עם שקעים אחרים", None),
    ("CAR CHARGER", None),
    ("CAR CHARGER POINT", None),
    ("לוח", None),
    ("6e", None),
)


def test_gold_phrases_keep_primary_type_and_leave_gaps():
    catalog = load_default_catalog()
    for phrase, expected in GOLD:
        hit = match_legend_text(phrase, catalog)
        got = hit.type_key if hit else None
        assert got == expected, f"{phrase!r}: {got} != {expected}"


def test_dump_rows_do_not_force_wrong_general_types():
    catalog = load_default_catalog()
    dump = json.loads(DUMP.read_text(encoding="utf-8"))
    rows = []
    for sample in dump.get("samples") or []:
        rows.extend(sample.get("rows") or [])
    rows.extend(dump.get("topCounts") or [])
    by_key = {row["key"]: row for row in rows if row.get("text")}
    wrong_socket = []
    wrong_panel = []
    for row in by_key.values():
        text = " ".join((row["text"] or "").split())
        hit = match_legend_text(text, catalog)
        if hit is None:
            continue
        lower = text.casefold()
        if "תאור" in lower and hit.type_key.startswith("power.socket"):
            wrong_socket.append((row.get("block"), text, hit.type_key))
        if "ללוח" in lower and hit.type_key.startswith("panel."):
            wrong_panel.append((row.get("block"), text, hit.type_key))
        if "טל" in lower and "כ" in lower and hit.type_key.startswith("power.socket"):
            wrong_socket.append((row.get("block"), text, hit.type_key))
    assert wrong_socket == []
    assert wrong_panel == []


def test_8e_to_80e_continuation_stays_for_review_when_attribute_cannot_apply():
    catalog = load_default_catalog()
    mapped = type_map_from_legend_rows(
        [
            dict(signature="block:8e", decodedText="בית תקע כח ישר ללוח", continuation=False),
            dict(
                signature="block:80e",
                decodedText='כנ"ל אך מוגן מים',
                continuation=True,
                continuesFrom="block:8e",
            ),
        ],
        catalog,
    )
    assert mapped["block:8e"][0] == "power.socket.dedicated"
    assert continuation_attribute('כנ"ל אך מוגן מים') == "ip"
    assert apply_continuation_type("power.socket.dedicated", "ip") is None
    assert "block:80e" not in mapped
