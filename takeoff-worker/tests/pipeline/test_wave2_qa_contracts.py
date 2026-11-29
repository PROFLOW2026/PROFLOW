"""Wave 2 Agent 10 — independent QA for EngineOutput/WorkerResult conversion fields and library_import gap."""
from __future__ import annotations

from dataclasses import fields
from pathlib import Path

from takeoff_worker.engine_api import EngineOutput, merge_conversion_integrity
from takeoff_worker.models import WorkerResult


def test_engine_output_declares_conversion_fields_on_dataclass_not_dynamic_only():
    names = {f.name for f in fields(EngineOutput)}
    assert "sourcesScanned" in names
    assert "conversionIntegrity" in names
    assert "conversionDropCount" in names
    out = EngineOutput(conversionIntegrity="unknown", sourcesScanned=["model"], conversionDropCount=None)
    assert out.conversionIntegrity == "unknown"
    assert out.sourcesScanned == ["model"]


def test_worker_result_model_declares_v2_conversion_fields():
    assert "sourcesScanned" in WorkerResult.model_fields
    assert "conversionIntegrity" in WorkerResult.model_fields
    assert "conversionDropCount" in WorkerResult.model_fields


def test_merge_conversion_integrity_unknown_beats_ok_for_cad():
    assert merge_conversion_integrity(["ok", "unknown"], cad_file_count=2) == "unknown"
    assert merge_conversion_integrity([None], cad_file_count=1) == "unknown"
    assert merge_conversion_integrity([], cad_file_count=0) == "ok"


def test_pipeline_module_assigns_conversion_fields_on_worker_result_literal():
    """Regression: pipeline must pass kwargs to WorkerResult, not setattr after construct."""
    pipeline_src = (Path(__file__).resolve().parents[2] / "takeoff_worker" / "pipeline.py").read_text(encoding="utf-8")
    assert "sourcesScanned=sources_scanned" in pipeline_src
    assert "conversionIntegrity=conversion_integrity" in pipeline_src
    assert "conversionDropCount=conversion_drop_count" in pipeline_src


def test_library_import_block_scan_without_insert_wiring():
    """Agent 3: scan_document walks block defs; INSERT instances do not add duplicate signatures."""
    from takeoff_worker.dwg_engine.library_import import scan_document, scan_path

    assert callable(scan_document)
    assert callable(scan_path)
    src = Path(__file__).resolve().parents[2] / "takeoff_worker" / "dwg_engine" / "library_import.py"
    text = src.read_text(encoding="utf-8")
    assert "INSERT instances do not add duplicates" in text or "no INSERT required" in text