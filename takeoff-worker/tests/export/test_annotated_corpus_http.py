"""Annotated export: real 7155 PDF + HTTP download path (mirrors worker /v1/export/annotated-pdf)."""
from __future__ import annotations

import glob
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from takeoff_worker.models import ExportDetection, TypeStyle, WorkerFile
from takeoff_worker.server import SECRET, app


def _corpus_pdf() -> str | None:
    base = os.path.expanduser("~/Downloads")
    hits = glob.glob(base + r"\FW__*\*\*\7155-A1-תאורה ג.pdf")
    if hits:
        return hits[0]
    return glob.glob(base + r"\FW__*\*\7155-A1-תאורה ג.pdf")[0] if glob.glob(base + r"\FW__*\*\7155-A1-תאורה ג.pdf") else None


def _lightg_sheet_and_detections():
    root = Path(__file__).resolve().parents[2]
    path = root / ".tmp" / "7155_light_g.json"
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    sheet = next(s for s in data["sheets"] if s.get("fileId") == "lightg" and s.get("sheetKey") == "p1")
    dets = []
    for d in data["detections"]:
        if d.get("fileId") != "lightg" or d.get("sheetKey") != "p1":
            continue
        dets.append(
            {
                "id": d["id"],
                "x": d["x"],
                "y": d["y"],
                "w": max(float(d.get("w") or 0), 1.0),
                "h": max(float(d.get("h") or 0), 1.0),
                "typeKey": d.get("typeKey"),
                "confidence": d.get("confidence") or "none",
            }
        )
        if len(dets) >= 50:
            break
    return sheet, dets


@pytest.fixture
def worker_secret(monkeypatch):
    monkeypatch.setenv("TAKEOFF_WORKER_SECRET", "test-secret")
    # server module reads SECRET at import; refresh for test client
    import takeoff_worker.server as srv

    monkeypatch.setattr(srv, "SECRET", "test-secret")


@pytest.mark.skipif(_corpus_pdf() is None or _lightg_sheet_and_detections() is None, reason="7155 corpus missing")
def test_annotated_export_via_download_url(worker_secret):
    pdf_path = _corpus_pdf()
    assert pdf_path
    sheet, detections = _lightg_sheet_and_detections()
    assert sheet and detections

    pdf_bytes = Path(pdf_path).read_bytes()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            if self.path != "/plan.pdf":
                self.send_response(404)
                self.end_headers()
                return
            auth = self.headers.get("Authorization", "")
            if auth != "Bearer test-bearer":
                self.send_response(401)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Length", str(len(pdf_bytes)))
            self.end_headers()
            self.wfile.write(pdf_bytes)

        def log_message(self, format, *args):  # noqa: A003
            return

    server = HTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        payload = {
            "contractVersion": 2,
            "jobBearer": "test-bearer",
            "file": WorkerFile(
                fileId="lightg",
                name="7155-A1-תאורה ג.pdf",
                kind="pdf",
                sizeBytes=len(pdf_bytes),
                downloadUrl=f"http://127.0.0.1:{port}/plan.pdf",
            ).model_dump(),
            "sheet": sheet,
            "detections": detections,
            "styles": [TypeStyle(typeKey="light.point", label="נקודה", colorHex="#ef4444").model_dump()],
            "title": "בדיקה",
            "boqSummary": [{"label": "סה\"כ", "quantity": 219, "unit": "יח'"}],
        }
        client = TestClient(app)
        res = client.post(
            "/v1/export/annotated-pdf",
            json=payload,
            headers={"x-takeoff-secret": "test-secret"},
        )
        assert res.status_code == 200, res.text[:500]
        assert res.content[:4] == b"%PDF"
        assert len(res.content) > 50_000
    finally:
        server.shutdown()


@pytest.mark.skipif(_corpus_pdf() is None, reason="7155 corpus missing")
def test_annotated_export_download_401_surfaces(worker_secret):
    """Regression: bad bearer on downloadUrl must not return opaque 501 without detail."""

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            self.send_response(401)
            self.end_headers()

        def log_message(self, format, *args):  # noqa: A003
            return

    server = HTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    sheet, detections = _lightg_sheet_and_detections() or ({}, [])
    try:
        client = TestClient(app)
        res = client.post(
            "/v1/export/annotated-pdf",
            json={
                "contractVersion": 2,
                "jobBearer": "bad",
                "file": {
                    "fileId": "f",
                    "name": "x.pdf",
                    "kind": "pdf",
                    "sizeBytes": 1,
                    "downloadUrl": f"http://127.0.0.1:{port}/plan.pdf",
                },
                "sheet": sheet or {
                    "sheetKey": "p1",
                    "fileId": "f",
                    "name": "p1",
                    "kind": "pdf_page",
                    "index": 0,
                    "widthPx": 100,
                    "heightPx": 100,
                    "analyzed": "full",
                },
                "detections": detections[:1]
                if detections
                else [{"id": "p1#1", "x": 1, "y": 1, "w": 2, "h": 2, "confidence": "high"}],
                "styles": [{"typeKey": "k", "label": "L", "colorHex": "#000"}],
                "title": "t",
            },
            headers={"x-takeoff-secret": "test-secret"},
        )
        assert res.status_code == 501
        assert "download" in res.json().get("detail", "").lower() or "401" in res.json().get("detail", "")
    finally:
        server.shutdown()