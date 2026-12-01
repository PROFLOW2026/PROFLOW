from takeoff_worker.merge.detection_union import absorb_detection, detection_copy_key, merge_detection_copies
from takeoff_worker.models import WorkerDetection


def _row(**kwargs) -> WorkerDetection:
    base = dict(
        id="p1#1",
        sheetKey="p1",
        fileId="pdf",
        source="pdf",
        x=1.0,
        y=2.0,
        signature="sig",
        signatureKind="pdf-shape",
        rawClass="socket",
        typeKey="power.socket",
        classifiedBy="none",
        confidence="high",
        reasons=[],
    )
    base.update(kwargs)
    return WorkerDetection(**base)


def test_copy_key_is_file_and_id():
    assert detection_copy_key(_row(fileId="a", id="1")) == ("a", "1")


def test_absorb_unions_instead_of_duplicating():
    bucket = {}
    absorb_detection(bucket, _row(reasons=["pdf_only"], candidateSheetKeys=["A"]))
    absorb_detection(bucket, _row(twinId="t1", candidateSheetKeys=["B"]))
    assert len(bucket) == 1
    merged = next(iter(bucket.values()))
    assert merged.twinId == "t1"
    assert merged.candidateSheetKeys == ["A", "B"]


def test_type_conflict_is_visible():
    merged = merge_detection_copies(
        _row(typeKey="light.recessed"),
        _row(typeKey="power.socket"),
    )
    assert "pdf_dwg_mismatch" in merged.reasons
