from __future__ import annotations

from takeoff_worker.classify.ambiguous_groups import skip_ambiguous_for_library_match
from takeoff_worker.classify.pipeline_classify import classify_detections
from takeoff_worker.data.catalog_loader import load_default_catalog
from takeoff_worker.models import SymbolLibraryEntry, WorkerDetection

HASH = "block:*geom:aaaaaaaaaaaaaaaa"


def _socket(**overrides: object) -> WorkerDetection:
    base = dict(
        id="d1",
        sheetKey="p1",
        fileId="f",
        source="dwg",
        x=1,
        y=2,
        signature="block:SOCKET",
        signatureKind="dwg-block",
        rawClass="SOCKET",
        blockName="SOCKET",
        typeKey=None,
        classifiedBy="none",
        confidence="none",
    )
    base.update(overrides)
    return WorkerDetection(**base)


def test_library_socket_with_geometry_hash_skips_ambiguous_group():
    catalog = load_default_catalog()
    det = _socket(geometryHash=HASH)
    library = [
        SymbolLibraryEntry(
            id="lib-socket",
            plannerKey="office",
            signatureKind="dwg-block",
            signature="block:SOCKET",
            geometryHash=HASH,
            typeKey="power.socket.single",
        )
    ]
    out = classify_detections([det], catalog=catalog, library=library, legend=[])[0]
    assert out.classifiedBy == "library"
    assert out.typeKey == "power.socket.single"
    assert "type_ambiguous" not in out.reasons


def test_confidence_only_socket_stays_in_ambiguous_group():
    catalog = load_default_catalog()
    det = _socket(typeKey="power.socket.single", classifiedBy="legend_text", confidence="high")
    out = classify_detections([det], catalog=catalog, library=[], legend=[])[0]
    assert out.classifiedBy == "legend_text"
    assert out.confidence == "high"
    assert "type_ambiguous" in out.reasons


def test_skip_helper_needs_library_type_and_hash():
    matched = _socket(typeKey="power.socket.single", classifiedBy="library", geometryHash=HASH)
    assert skip_ambiguous_for_library_match(matched) is True
    assert skip_ambiguous_for_library_match(_socket(typeKey="power.socket.single", classifiedBy="library")) is False
    assert (
        skip_ambiguous_for_library_match(
            _socket(typeKey="power.socket.single", classifiedBy="legend_text", geometryHash=HASH)
        )
        is False
    )
