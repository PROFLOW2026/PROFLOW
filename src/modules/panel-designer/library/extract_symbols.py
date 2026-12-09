"""One-off read of 3031-SW.dwg into extracted-symbols.json. Does not touch takeoff."""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import ezdxf

ROOT = Path(__file__).resolve().parents[4]
WORKER = ROOT / "takeoff-worker"
sys.path.insert(0, str(WORKER))
from takeoff_worker.dwg_engine.convert import find_dwg2dxf  # noqa: E402

SRC = Path(r"C:\Users\ERAN YOSEF\Downloads\בדיקה\3031-SW.dwg")
OUT = Path(__file__).resolve().parent / "extracted-symbols.json"


def path_of(entity) -> str:
    kind = entity.dxftype()
    if kind == "LINE":
        a, b = entity.dxf.start, entity.dxf.end
        return f"M {a.x:.2f} {a.y:.2f} L {b.x:.2f} {b.y:.2f}"
    if kind == "CIRCLE":
        c, r = entity.dxf.center, entity.dxf.radius
        return (
            f"M {c.x - r:.2f} {c.y:.2f} "
            f"A {r:.2f} {r:.2f} 0 1 0 {c.x + r:.2f} {c.y:.2f} "
            f"A {r:.2f} {r:.2f} 0 1 0 {c.x - r:.2f} {c.y:.2f}"
        )
    if kind == "ARC":
        tool = entity.construction_tool()
        start = tool.start_point
        end = tool.end_point
        r = entity.dxf.radius
        return f"M {start.x:.2f} {start.y:.2f} A {r:.2f} {r:.2f} 0 0 1 {end.x:.2f} {end.y:.2f}"
    if kind == "LWPOLYLINE":
        points = [(p[0], p[1]) for p in entity.get_points("xy")]
        if not points:
            return ""
        parts = [f"M {points[0][0]:.2f} {points[0][1]:.2f}"]
        for x, y in points[1:]:
            parts.append(f"L {x:.2f} {y:.2f}")
        if entity.closed:
            parts.append("Z")
        return " ".join(parts)
    return ""


def block_svg(block) -> tuple[str, str, int]:
    paths: list[str] = []
    xs: list[float] = []
    ys: list[float] = []
    for entity in block:
        d = path_of(entity)
        if not d:
            continue
        paths.append(d)
        for token in d.replace("M", " ").replace("L", " ").replace("A", " ").replace("Z", " ").split():
            try:
                value = float(token)
            except ValueError:
                continue
            if len(xs) == len(ys):
                xs.append(value)
            else:
                ys.append(value)
    if not xs or not ys:
        svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>'
        return svg, hashlib.sha1(b"empty").hexdigest()[:12], 0
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    pad = 1
    width = max(max_x - min_x, 1) + pad * 2
    height = max(max_y - min_y, 1) + pad * 2
    # CAD Y grows up; SVG Y grows down.
    body = []
    for d in paths:
        body.append(f'<path d="{d}" fill="none" stroke="currentColor" stroke-width="0.4"/>')
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{min_x - pad:.2f} {-(max_y + pad):.2f} {width:.2f} {height:.2f}">'
        f'<g transform="scale(1,-1)">{"".join(body)}</g></svg>'
    )
    digest = hashlib.sha1("\n".join(sorted(paths)).encode("utf-8")).hexdigest()[:12]
    return svg, digest, len(paths)


def main() -> int:
    exe = find_dwg2dxf()
    if exe is None or not SRC.is_file():
        print("missing converter or source", file=sys.stderr)
        return 2
    work = Path(tempfile.mkdtemp(prefix="panel_lib_"))
    try:
        ascii_in = work / "input.dwg"
        shutil.copy2(SRC, ascii_in)
        dxf = work / "input.dxf"
        proc = subprocess.run(
            [str(exe), "-y", "-o", str(dxf), str(ascii_in)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=180,
        )
        if proc.returncode != 0 or not dxf.is_file():
            print("convert failed", file=sys.stderr)
            return 1
        doc = ezdxf.readfile(str(dxf))
        blocks = []
        for block in doc.blocks:
            name = block.name
            if not name or name.startswith("*") or name in {"*Model_Space", "*Paper_Space"}:
                continue
            svg, digest, count = block_svg(block)
            tags = []
            texts = []
            for entity in block:
                if entity.dxftype() == "ATTDEF":
                    tags.append(str(entity.dxf.tag))
                if entity.dxftype() in {"TEXT", "MTEXT"}:
                    raw = entity.text if entity.dxftype() == "MTEXT" else entity.dxf.text
                    if isinstance(raw, str) and raw.strip():
                        texts.append(raw.strip()[:80])
            blocks.append(
                {
                    "name": name,
                    "geometryHash": digest,
                    "pathCount": count,
                    "svg": svg,
                    "attributeTags": tags,
                    "texts": texts[:6],
                }
            )
        blocks.sort(key=lambda row: row["name"].lower())
        OUT.write_text(
            json.dumps({"sourceFile": "3031-SW.dwg", "blocks": blocks}, ensure_ascii=False),
            encoding="utf-8",
        )
        print(f"blocks {len(blocks)} -> {OUT}")
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
