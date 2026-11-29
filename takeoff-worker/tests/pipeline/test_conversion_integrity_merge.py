from takeoff_worker.engine_api import merge_conversion_integrity, merge_sources_scanned


def test_pdf_only_is_ok():
    assert merge_conversion_integrity([], cad_file_count=0) == "ok"


def test_cad_without_drop_count_is_unknown_not_ok():
    assert merge_conversion_integrity([None], cad_file_count=1) == "unknown"
    assert merge_conversion_integrity(["unknown"], cad_file_count=1) == "unknown"


def test_lossy_beats_ok():
    assert merge_conversion_integrity(["ok", "lossy"], cad_file_count=2) == "lossy"


def test_unknown_beats_lossy():
    assert merge_conversion_integrity(["lossy", "unknown"], cad_file_count=2) == "unknown"


def test_missing_cad_output_is_unknown():
    assert merge_conversion_integrity(["ok"], cad_file_count=2) == "unknown"


def test_sources_union_stable_order():
    assert merge_sources_scanned([["paper", "model"], ["xref"]]) == ["model", "paper", "xref"]
