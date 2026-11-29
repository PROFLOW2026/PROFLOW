"""DWG → DXF via external LibreDWG dwg2dxf (GPLv3 subprocess only)."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

import ezdxf

DEFAULT_TIMEOUT_SEC = 600
INVENTORY_SCHEMA = 1
# Full dwgread JSON for a large drawing can be hundreds of MB. Above this we
# refuse to parse and leave the drop count unknown rather than risk the worker.
JSON_INVENTORY_MAX_BYTES = 32 * 1024 * 1024

# Classes the takeoff engine actually counts. BLOCK is the block-table name
# set (not the BLOCK/ENDBLK marker pair).
ENTITY_KEYS = ("INSERT", "ATTRIB", "ATTDEF", "LINE", "LWPOLYLINE", "POLYLINE")
INVENTORY_KEYS = ENTITY_KEYS + ("BLOCK",)
_SPACE_BLOCKS = frozenset({"*Model_Space", "*Paper_Space", "*MODEL_SPACE", "*PAPER_SPACE"})
_NONFINITE = re.compile(r"\b(?:nan|inf)\b", re.IGNORECASE)
_ERROR_LINE = re.compile(r"^\s*ERROR\b", re.IGNORECASE)


@dataclass
class ConvertResult:
    dxf_path: str
    unstable_objects: int
    libredwg_version: str | None
    stderr_tail: str
    convert_secs: float = 0.0
    cache_hit: bool = False
    conversion_drop_count: int | None = None
    inventory_before: dict[str, int] | None = None
    inventory_after: dict[str, int] | None = None
    missing_block_names: tuple[str, ...] = ()
    inventory_source: str = "unavailable"
    stale_attrib: bool = False
    inventory_note: str = "not_measured"


def libredwg_engine_label(exe: Path | None) -> str:
    """Version slot for engineVersions — basename only, never a host path."""
    if exe is None:
        return "not_found"
    return exe.name


def find_dwg2dxf() -> Path | None:
    env = os.environ.get("LIBREDWG_DWG2DXF")
    if env and Path(env).is_file():
        return Path(env)
    here = Path(__file__).resolve().parents[2]  # takeoff-worker/
    for name in ("dwg2dxf.exe", "dwg2dxf"):
        cand = here / "tools" / "bin" / name
        if cand.is_file():
            return cand
    found = shutil.which("dwg2dxf") or shutil.which("dwg2dxf.exe")
    return Path(found) if found else None


def find_dwgread() -> Path | None:
    """dwgread ships beside dwg2dxf. It is the same LibreDWG decoder, JSON sink."""
    env = os.environ.get("LIBREDWG_DWGREAD")
    if env and Path(env).is_file():
        return Path(env)
    dxf_exe = find_dwg2dxf()
    if dxf_exe is not None:
        for name in ("dwgread.exe", "dwgread"):
            cand = dxf_exe.with_name(name)
            if cand.is_file():
                return cand
    here = Path(__file__).resolve().parents[2]
    for name in ("dwgread.exe", "dwgread"):
        cand = here / "tools" / "bin" / name
        if cand.is_file():
            return cand
    found = shutil.which("dwgread") or shutil.which("dwgread.exe")
    return Path(found) if found else None


def _count_unstable(output: str) -> int:
    n = 0
    for line in output.splitlines():
        if "Unstable" in line or "unstable" in line.lower():
            n += 1
        m = re.search(r"(\d+)\s+unstable", line, re.I)
        if m:
            n = max(n, int(m.group(1)))
    return n


def _decode_error_count(output: str) -> int:
    return sum(1 for line in output.splitlines() if _ERROR_LINE.match(line))


def _stale_attrib(output: str) -> bool:
    return "stale attrib" in output.lower()


def _handle_is_null(handle: object) -> bool:
    """LibreDWG JSON handles are [code, ...value]. A zero value is no target."""
    if not isinstance(handle, list) or len(handle) < 2:
        return True
    return all(part == 0 for part in handle[1:])


def _relevant_block_name(name: object) -> bool:
    if not isinstance(name, str) or not name or name == "*":
        return False
    return name not in _SPACE_BLOCKS


def _empty_counts() -> dict[str, int]:
    return {key: 0 for key in INVENTORY_KEYS}


def inventory_json_objects(objects: object) -> tuple[dict[str, int], Counter[str]]:
    """Count relevant entities and real block-table names from dwgread JSON."""
    counts = _empty_counts()
    names: Counter[str] = Counter()
    if not isinstance(objects, list):
        return counts, names
    for obj in objects:
        if not isinstance(obj, dict):
            continue
        kind = obj.get("entity")
        if isinstance(kind, str) and kind in ENTITY_KEYS:
            counts[kind] += 1
        if obj.get("object") != "BLOCK_HEADER":
            continue
        if _handle_is_null(obj.get("block_entity")):
            continue
        if _relevant_block_name(obj.get("name")):
            names[str(obj["name"])] += 1
    counts["BLOCK"] = sum(names.values())
    return counts, names


def inventory_dxf(path: str | Path) -> tuple[dict[str, int], Counter[str]]:
    """Count the same classes ezdxf can see after dwg2dxf."""
    doc = ezdxf.readfile(str(path))
    counts = _empty_counts()
    for entity in doc.entitydb.values():
        kind = entity.dxftype()
        if kind in ENTITY_KEYS:
            counts[kind] += 1
    names: Counter[str] = Counter()
    for block in doc.blocks:
        if _relevant_block_name(block.name):
            names[block.name] += 1
    counts["BLOCK"] = sum(names.values())
    return counts, names


def compare_relevant_inventory(
    before_counts: dict[str, int],
    after_counts: dict[str, int],
    before_names: Counter[str],
    after_names: Counter[str],
) -> tuple[int, tuple[str, ...]]:
    """Positive shortfall only. Extra DXF records do not cancel a missing one.

    BLOCK is compared by name so a phantom header LibreDWG drops (null
    block_entity, bare ``*``) is not a professional loss. Entity shortfall and
    a missing block name can both count when a whole block definition is lost.
    """
    missing: list[str] = []
    for name in sorted(before_names):
        short = before_names[name] - after_names.get(name, 0)
        if short > 0:
            missing.extend([name] * short)
    entity_drop = 0
    for key in ENTITY_KEYS:
        entity_drop += max(0, int(before_counts.get(key, 0)) - int(after_counts.get(key, 0)))
    return entity_drop + len(missing), tuple(missing)


def resolve_dwg_conversion_integrity(
    *,
    unstable_objects: int,
    conversion_drop_count: int | None,
    stale_attrib: bool = False,
) -> str:
    """DWG stays unknown unless we measured a real loss.

    A zero drop between dwgread JSON and dwg2dxf is export parity of one
    decoder, not proof the DWG object map was fully read. That cannot be ``ok``.
    """
    if unstable_objects > 0 or stale_attrib:
        return "lossy"
    if conversion_drop_count is not None and conversion_drop_count > 0:
        return "lossy"
    return "unknown"


def conversion_stat_fields(result: ConvertResult) -> dict[str, float]:
    stats: dict[str, float] = {
        "dwg_stale_attrib": 1.0 if result.stale_attrib else 0.0,
        "dwg_inventory_measured": 1.0 if result.inventory_source == "libredwg_json" else 0.0,
        "dwg_missing_blocks": float(len(result.missing_block_names)),
    }
    if result.conversion_drop_count is not None:
        stats["dwg_conversion_drop_count"] = float(result.conversion_drop_count)
    for prefix, payload in (("before", result.inventory_before), ("after", result.inventory_after)):
        if not payload:
            continue
        for key, value in payload.items():
            stats[f"dwg_{prefix}_{key.lower()}"] = float(value)
    return stats


def _unavailable(note: str, stale: bool) -> dict[str, object]:
    return {
        "conversion_drop_count": None,
        "inventory_before": None,
        "inventory_after": None,
        "missing_block_names": (),
        "inventory_source": "unavailable",
        "stale_attrib": stale,
        "inventory_note": note,
    }


def measure_export_parity(
    dwg_path: str | Path,
    dxf_path: str | Path,
    *,
    dwg2dxf_stderr: str,
    timeout_sec: float = DEFAULT_TIMEOUT_SEC,
) -> dict[str, object]:
    """Compare dwgread JSON to the DXF. Same decoder: parity is not coverage."""
    stale = _stale_attrib(dwg2dxf_stderr)
    errors = _decode_error_count(dwg2dxf_stderr)
    exe = find_dwgread()
    if exe is None:
        return _unavailable("dwgread_missing", stale)
    work = tempfile.mkdtemp(prefix="takeoff_dwgread_")
    try:
        ascii_in = Path(work) / "input.dwg"
        shutil.copy2(dwg_path, ascii_in)
        json_path = Path(work) / "input.json"
        try:
            proc = subprocess.run(
                [str(exe), "-O", "JSON", "-o", str(json_path), str(ascii_in)],
                capture_output=True,
                text=True,
                timeout=timeout_sec,
                encoding="utf-8",
                errors="replace",
            )
        except subprocess.TimeoutExpired:
            return _unavailable("dwgread_timeout", stale)
        read_err = (proc.stdout or "") + "\n" + (proc.stderr or "")
        errors += _decode_error_count(read_err)
        if proc.returncode != 0 or not json_path.is_file():
            return _unavailable("dwgread_failed", stale)
        if json_path.stat().st_size > JSON_INVENTORY_MAX_BYTES:
            return _unavailable("json_too_large", stale)
        raw = json_path.read_text(encoding="utf-8", errors="replace")
        if _NONFINITE.search(raw):
            return _unavailable("json_nan", stale)
        if errors:
            return _unavailable("decode_error", stale)
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            return _unavailable("json_invalid", stale)
        objects = data.get("OBJECTS") if isinstance(data, dict) else None
        if not isinstance(objects, list) or not objects:
            return _unavailable("json_empty", stale)
        try:
            after_counts, after_names = inventory_dxf(dxf_path)
        except Exception:
            return _unavailable("dxf_unreadable", stale)
        before_counts, before_names = inventory_json_objects(objects)
        drop, missing = compare_relevant_inventory(before_counts, after_counts, before_names, after_names)
        return {
            "conversion_drop_count": drop,
            "inventory_before": before_counts,
            "inventory_after": after_counts,
            "missing_block_names": missing,
            "inventory_source": "libredwg_json",
            "stale_attrib": stale,
            "inventory_note": "same_decoder_not_coverage",
        }
    except OSError:
        return _unavailable("inventory_failed", stale)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _apply_measure(result: ConvertResult, measured: dict[str, object]) -> ConvertResult:
    result.conversion_drop_count = measured["conversion_drop_count"]  # type: ignore[assignment]
    result.inventory_before = measured["inventory_before"]  # type: ignore[assignment]
    result.inventory_after = measured["inventory_after"]  # type: ignore[assignment]
    result.missing_block_names = measured["missing_block_names"]  # type: ignore[assignment]
    result.inventory_source = str(measured["inventory_source"])
    result.stale_attrib = bool(measured["stale_attrib"])
    result.inventory_note = str(measured["inventory_note"])
    return result


def conversion_meta(source: str, result: ConvertResult) -> dict[str, object]:
    return {
        "inventory_schema": INVENTORY_SCHEMA,
        "source": source,
        "unstable_objects": result.unstable_objects,
        "libredwg_version": result.libredwg_version,
        "stderr_tail": (result.stderr_tail or "")[-500:],
        "convert_secs": result.convert_secs,
        "conversion_drop_count": result.conversion_drop_count,
        "inventory_before": result.inventory_before,
        "inventory_after": result.inventory_after,
        "missing_block_names": list(result.missing_block_names),
        "inventory_source": result.inventory_source,
        "stale_attrib": result.stale_attrib,
        "inventory_note": result.inventory_note,
    }


def meta_has_inventory(meta: dict) -> bool:
    return (
        meta.get("inventory_schema") == INVENTORY_SCHEMA
        and "conversion_drop_count" in meta
        and "inventory_source" in meta
    )


def result_from_meta(dxf_path: str, meta: dict) -> ConvertResult:
    missing = meta.get("missing_block_names") or []
    before = meta.get("inventory_before")
    after = meta.get("inventory_after")
    return ConvertResult(
        dxf_path=dxf_path,
        unstable_objects=int(meta.get("unstable_objects", 0)),
        libredwg_version=meta.get("libredwg_version"),
        stderr_tail=str(meta.get("stderr_tail") or ""),
        convert_secs=float(meta.get("convert_secs", 0)),
        cache_hit=True,
        conversion_drop_count=meta.get("conversion_drop_count"),
        inventory_before=dict(before) if isinstance(before, dict) else None,
        inventory_after=dict(after) if isinstance(after, dict) else None,
        missing_block_names=tuple(str(name) for name in missing),
        inventory_source=str(meta.get("inventory_source") or "unavailable"),
        stale_attrib=bool(meta.get("stale_attrib")),
        inventory_note=str(meta.get("inventory_note") or "not_measured"),
    )


def convert_dwg_to_dxf(
    dwg_path: str,
    *,
    out_dir: str | None = None,
    timeout_sec: float = DEFAULT_TIMEOUT_SEC,
) -> ConvertResult:
    exe = find_dwg2dxf()
    if exe is None:
        raise FileNotFoundError("dwg2dxf not found (set LIBREDWG_DWG2DXF or install tools/bin)")

    t0 = time.perf_counter()
    work = out_dir or tempfile.mkdtemp(prefix="takeoff_dwg_")
    # LibreDWG on Windows often fails on non-ASCII paths — copy to a safe temp name.
    ascii_in = Path(work) / "input.dwg"
    shutil.copy2(dwg_path, ascii_in)
    out = Path(work) / "input.dxf"
    cmd = [str(exe), "-y", "-o", str(out), str(ascii_in)]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout_sec,
            encoding="utf-8",
            errors="replace",
        )
    except subprocess.TimeoutExpired as e:
        raise TimeoutError(f"dwg2dxf timed out after {timeout_sec}s") from e

    combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
    if not out.is_file() or proc.returncode != 0:
        tail = "\n".join(combined.splitlines()[-12:])
        raise RuntimeError(f"dwg_convert_failed (rc={proc.returncode}): {tail}")

    ver = None
    for line in combined.splitlines():
        if "LibreDWG" in line or "version" in line.lower():
            ver = line.strip()[:120]
            break

    result = ConvertResult(
        dxf_path=str(out),
        unstable_objects=_count_unstable(combined),
        libredwg_version=ver,
        stderr_tail="\n".join(combined.splitlines()[-8:]),
        convert_secs=round(time.perf_counter() - t0, 3),
        cache_hit=False,
    )
    measured = measure_export_parity(
        ascii_in,
        out,
        dwg2dxf_stderr=combined,
        timeout_sec=timeout_sec,
    )
    return _apply_measure(result, measured)
