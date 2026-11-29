"""Hebrew RTL BOQ PDF export.

Professional BOQ lines mix Hebrew, English, digits and codes on one line.
Noto Sans Hebrew has no Latin glyphs, so Latin/digit/code runs use Helvetica
on the same baseline. Hebrew runs keep Noto Sans Hebrew.
"""
from __future__ import annotations

import io
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen import canvas

from takeoff_worker.models import ExportBoqPdfRequest

from .bidi_he import _is_heb, shape_rtl

_FONTS = Path(__file__).parent / "fonts"
_HEB_FONT = "BoqHeb"
_LAT_FONT = "Helvetica"


def _register_hebrew_font() -> str | None:
    fp = _FONTS / "NotoSansHebrew-Regular.ttf"
    if not fp.is_file():
        return None
    if _HEB_FONT not in pdfmetrics.getRegisteredFontNames():
        from reportlab.pdfbase.ttfonts import TTFont

        pdfmetrics.registerFont(TTFont(_HEB_FONT, str(fp)))
    return _HEB_FONT


def draw_mixed_string(c: canvas.Canvas, x: float, y: float, text: str, size: float) -> float:
    """Draw one visual line with Hebrew + Latin/digits/codes. Returns x after the last glyph."""
    visual = shape_rtl(text)
    heb = _register_hebrew_font()
    cx = x
    i = 0
    n = len(visual)
    while i < n:
        hebrew_run = heb is not None and _is_heb(visual[i])
        j = i + 1
        while j < n and (heb is not None and _is_heb(visual[j])) == hebrew_run:
            j += 1
        run = visual[i:j]
        font = heb if hebrew_run else _LAT_FONT
        c.setFont(font, size)
        c.drawString(cx, y, run)
        cx += c.stringWidth(run, font, size)
        i = j
    return cx


def export_boq_pdf(req: ExportBoqPdfRequest) -> bytes:
    buf = io.BytesIO()
    w, h = A4
    c = canvas.Canvas(buf, pagesize=A4)
    _register_hebrew_font()

    draw_mixed_string(c, 20 * mm, h - 25 * mm, req.title, 16)
    if req.subtitle:
        draw_mixed_string(c, 20 * mm, h - 32 * mm, req.subtitle, 11)

    if not req.approved:
        c.saveState()
        c.setFillColor(colors.Color(1, 0, 0, alpha=0.12))
        c.translate(w / 2, h / 2)
        c.rotate(35)
        # Centred mixed watermark: measure then draw from mid-width.
        sample = shape_rtl("טיוטה - לא מאומת")
        heb = _register_hebrew_font()
        width = 0.0
        i = 0
        while i < len(sample):
            hebrew_run = heb is not None and _is_heb(sample[i])
            j = i + 1
            while j < len(sample) and (heb is not None and _is_heb(sample[j])) == hebrew_run:
                j += 1
            font = heb if hebrew_run else _LAT_FONT
            width += c.stringWidth(sample[i:j], font, 40)
            i = j
        draw_mixed_string(c, -width / 2, 0, "טיוטה - לא מאומת", 40)
        c.restoreState()

    y = h - 45 * mm
    headers = ["כמות", "יחידה", "תיאור", "קומה", "אזור", "סטטוס"]
    xcols = [20, 35, 55, 130, 155, 175]
    for i, hdr in enumerate(headers):
        draw_mixed_string(c, xcols[i] * mm, y, hdr, 9)
    y -= 6 * mm
    c.line(18 * mm, y, w - 18 * mm, y)
    y -= 5 * mm

    for line in req.lines:
        if y < 25 * mm:
            c.showPage()
            y = h - 25 * mm
        qty = "—" if line.status in ("quantity_undetermined", "כמות לא נקבעה") else f"{line.quantity:g}"
        draw_mixed_string(c, xcols[0] * mm, y, qty, 9)
        draw_mixed_string(c, xcols[1] * mm, y, line.unit, 9)
        draw_mixed_string(c, xcols[2] * mm, y, line.label[:48], 9)
        draw_mixed_string(c, xcols[3] * mm, y, line.floor or "-", 9)
        draw_mixed_string(c, xcols[4] * mm, y, line.area or "-", 9)
        draw_mixed_string(c, xcols[5] * mm, y, line.status, 9)
        y -= 5 * mm

    y -= 5 * mm
    draw_mixed_string(c, 20 * mm, y, "הגבלות / Limitations", 8)
    y -= 4 * mm
    for lim in req.limitations[:12]:
        draw_mixed_string(c, 22 * mm, y, f"- {lim}", 8)
        y -= 4 * mm

    c.showPage()
    c.save()
    return buf.getvalue()
