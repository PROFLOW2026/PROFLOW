"""Compare saved 3643 host-only detections with the current isolated engine. No Production, no SQL."""
from __future__ import annotations

import json
from collections import Counter, defaultdict
from pathlib import Path

from takeoff_worker.classify.legend_map import match_legend_text
from takeoff_worker.classify.pipeline_classify import classify_detections, classify_legend_entries
from takeoff_worker.data.catalog_loader import load_default_catalog
from takeoff_worker.dwg_engine.engine import DwgEngine
from takeoff_worker.models import JobOptions

REPO = Path(__file__).resolve().parents[2]
SAVED = REPO / "docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/3643-raw-host-only.json"
OUT = REPO / "docs/audits/exlfy-legend-quantity-identity-2026-12-02.json"
DWG = REPO / "tmp-3096-el" / "3643-EL - Standard" / "3643-EL.dwg"
NEEDLES = ("9e", "8e", "80e", "222e", "12e", "1e", "6ae", "8-3e", "25-3e", "6e")


def _block(det) -> str:
    if isinstance(det, dict):
        name = det.get("blockName") or (det.get("signature") or "")
    else:
        name = getattr(det, "blockName", None) or getattr(det, "signature", "") or ""
    return str(name).replace("block:", "").lower()


def _reasons(det) -> set[str]:
    if isinstance(det, dict):
        return set(det.get("reasons") or [])
    return set(getattr(det, "reasons", None) or [])


def _key(det) -> tuple[str, str]:
    if isinstance(det, dict):
        return (str(det.get("sheetKey") or ""), str(det.get("sourceHandle") or ""))
    return (str(det.sheetKey or ""), str(det.sourceHandle or ""))


def _xy(det) -> tuple[float, float]:
    if isinstance(det, dict):
        return (round(float(det.get("x") or 0), 3), round(float(det.get("y") or 0), 3))
    return (round(float(det.x), 3), round(float(det.y), 3))


def _zone(det) -> bool:
    return "legend_zone" in _reasons(det)


def _summarize(dets, linears):
    plan = [d for d in dets if not _zone(d)]
    zone = [d for d in dets if _zone(d)]
    typed = [d for d in plan if (d.get("typeKey") if isinstance(d, dict) else d.typeKey)]
    by_block = defaultdict(lambda: {"all": 0, "plan": 0, "zone": 0, "typed": Counter()})
    for det in dets:
        name = _block(det)
        by_block[name]["all"] += 1
        if _zone(det):
            by_block[name]["zone"] += 1
        else:
            by_block[name]["plan"] += 1
            key = (det.get("typeKey") if isinstance(det, dict) else det.typeKey) or "NONE"
            by_block[name]["typed"][key] += 1
    return {
        "detections": len(dets),
        "plan": len(plan),
        "legend_zone": len(zone),
        "plan_typed": len(typed),
        "plan_untyped": len(plan) - len(typed),
        "linears": len(linears),
        "needles": {
            name: {
                "all": by_block[name]["all"],
                "plan": by_block[name]["plan"],
                "legend_zone": by_block[name]["zone"],
                "types": dict(by_block[name]["typed"]),
            }
            for name in NEEDLES
        },
    }


def main() -> None:
    saved = json.loads(SAVED.read_text(encoding="utf-8"))
    saved_dets = saved["detections"]
    saved_linears = saved.get("linear") or saved.get("linears") or []
    catalog = load_default_catalog()
    dwg = DWG if DWG.is_file() else Path(r"C:\Users\ERAN YOSEF\Downloads\3643-EL - Standard\3643-EL.dwg")
    out = DwgEngine().analyze(
        str(dwg),
        "3643",
        kind="dwg",
        xref_paths={},
        options=JobOptions(renderPreview=False, previewMaxEdgePx=2048),
        library=[],
    )
    legend = classify_legend_entries(out.legend, catalog, library=[])
    now_dets = classify_detections(out.detections, catalog=catalog, library=[], legend=legend)
    now_linears = list(getattr(out, "linear", None) or [])

    saved_by = {_key(d): d for d in saved_dets}
    now_by = {_key(d): d for d in now_dets}
    shared = set(saved_by) & set(now_by)
    only_saved = set(saved_by) - set(now_by)
    only_now = set(now_by) - set(saved_by)
    status_change = []
    for key in sorted(shared):
        before = saved_by[key]
        after = now_by[key]
        if _zone(before) != _zone(after) or _block(before) != _block(after):
            status_change.append(
                {
                    "sheet": key[0],
                    "handle": key[1],
                    "block": _block(after),
                    "xy": _xy(after),
                    "before_zone": _zone(before),
                    "after_zone": _zone(after),
                    "before_type": before.get("typeKey"),
                    "after_type": after.typeKey,
                }
            )
    lost_plan = []
    for key in sorted(only_saved):
        det = saved_by[key]
        if _zone(det):
            continue
        lost_plan.append(
            {
                "sheet": key[0],
                "handle": key[1],
                "block": _block(det),
                "xy": _xy(det),
                "type": det.get("typeKey"),
            }
        )
    gained_plan = []
    for key in sorted(only_now):
        det = now_by[key]
        if _zone(det):
            continue
        gained_plan.append(
            {
                "sheet": key[0],
                "handle": key[1],
                "block": _block(det),
                "xy": _xy(det),
                "type": det.typeKey,
            }
        )

    needle_lost = defaultdict(list)
    for row in status_change:
        if row["after_zone"] and not row["before_zone"] and row["block"] in NEEDLES:
            needle_lost[row["block"]].append(row)
    for row in lost_plan:
        if row["block"] in NEEDLES:
            needle_lost[row["block"]].append({**row, "kind": "missing"})

    phrases = {
        "1e": 'תאורה פנדל תלוי ובית נורה מפלסטיק נק\' לתאורה תקרתית, צינור 02 + מוליכים 5.1 ממ"ר, סיום בגוף',
        "6ae": "בית תקע כח משולב עם שקעים אחרים",
        "8e": "בית תקע כח ישר ללוח",
        "80e": 'כנ"ל אך מוגן מים',
        "8-3e": "בית תקע כח תלת פאזי",
        "25-3e": "בית תקע תלת-פאזי",
    }
    phrase_map = {name: (match_legend_text(text, catalog).type_key if match_legend_text(text, catalog) else None) for name, text in phrases.items()}

    zone_xy = defaultdict(list)
    for det in now_dets:
        if not _zone(det):
            continue
        zone_xy[_block(det)].append(
            {
                "sheet": det.sheetKey,
                "handle": det.sourceHandle,
                "xy": _xy(det),
                "type": det.typeKey,
            }
        )
    legend_rows = []
    for row in legend:
        sig = (row.signature or "").replace("block:", "").lower()
        if sig not in NEEDLES and "כנ" not in (row.decodedText or ""):
            continue
        box = row.textBox
        legend_rows.append(
            {
                "block": sig,
                "type": row.typeKey,
                "continuation": row.continuation,
                "continuesFrom": getattr(row, "continuesFrom", None),
                "textBox": [round(box.x0, 3), round(box.y0, 3), round(box.x1, 3), round(box.y1, 3)] if box else None,
                "text": (row.decodedText or row.rawText or "")[:160],
                "legendInserts": zone_xy.get(sig, []),
            }
        )

    saved_linear_ids = sorted(
        {
            str(item.get("sourceHandle") or item.get("id") or "")
            for item in saved_linears
            if isinstance(item, dict)
        }
    )
    now_linear_ids = sorted({str(item.sourceHandle or item.id) for item in now_linears})
    payload = {
        "saved": _summarize(saved_dets, saved_linears),
        "now": _summarize(now_dets, now_linears),
        "identity": {
            "shared": len(shared),
            "onlySaved": len(only_saved),
            "onlyNow": len(only_now),
            "statusChanges": status_change,
            "lostPlanInstallations": lost_plan,
            "gainedPlanInstallations": gained_plan,
            "needleStatus": {k: v for k, v in needle_lost.items()},
        },
        "linears": {
            "saved": saved.get("linearHandleCount") or len(saved.get("linears") or []),
            "now": len(now_linears),
            "savedHandles": len(saved_linear_ids),
            "nowHandles": len(now_linear_ids),
            "onlySaved": sorted(set(saved_linear_ids) - set(now_linear_ids))[:20],
            "onlyNow": sorted(set(now_linear_ids) - set(saved_linear_ids))[:20],
        },
        "legendRowCount": {"savedWarning": 118, "now": len(legend)},
        "phrases": phrase_map,
        "legendNeedles": legend_rows,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: payload[k] for k in ("saved", "now", "linears", "phrases")}, ensure_ascii=False, indent=2))
    print("identity", {k: payload["identity"][k] for k in ("shared", "onlySaved", "onlyNow")})
    print("lostPlan", len(lost_plan), "gainedPlan", len(gained_plan), "status", len(status_change))
    print("needleStatus", json.dumps(payload["identity"]["needleStatus"], ensure_ascii=False, indent=2))
    print("legendNeedles", json.dumps(legend_rows, ensure_ascii=False, indent=2))
    print("wrote", OUT)


if __name__ == "__main__":
    main()
