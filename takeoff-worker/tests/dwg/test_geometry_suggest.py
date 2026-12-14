from takeoff_worker.classify.library_match import planner_library_index, resolve_library_hit
from takeoff_worker.dwg_engine.geometry_suggest import annotate_exact_hash_suggestions, suggest_similar
from takeoff_worker.dwg_engine.legend_types import legend_geometry_type_map
from takeoff_worker.models import SymbolLibraryEntry, WorkerDetection


def _entry(signature: str, type_key: str, geometry: str, aliases: list[str] | None = None) -> SymbolLibraryEntry:
    return SymbolLibraryEntry(
        id=signature,
        plannerKey="office",
        signatureKind="dwg-block",
        signature=signature,
        geometryHash=geometry,
        typeKey=type_key,
        aliases=aliases or [],
    )


def _detection(signature: str, geometry: str) -> WorkerDetection:
    return WorkerDetection(
        id="s#1",
        sheetKey="s",
        fileId="f",
        source="dwg",
        x=0,
        y=0,
        signature=signature,
        signatureKind="dwg-block",
        rawClass=signature.removeprefix("block:"),
        geometryHash=geometry,
    )


def test_alias_matches_only_when_the_hash_is_unchanged():
    library = [_entry("block:1e", "light.point", "block:*geom:aaaaaaa1", ["block:LU24"])]
    index = planner_library_index(library)
    hit = resolve_library_hit(_detection("block:LU24", "block:*geom:aaaaaaa1"), index)
    assert hit is not None and hit.typeKey == "light.point"
    assert resolve_library_hit(_detection("block:LU24", "block:*geom:bbbbbbb2"), index) is None


def test_legend_geometry_requires_one_meaning():
    rows = [
        {"signature": "block:dla3", "geometryHash": "block:*geom:panel01", "decodedText": "לוח חשמל ראשי"},
        {"signature": "block:other", "geometryHash": "block:*geom:panel01", "decodedText": "שקע כח"},
    ]
    mapped = legend_geometry_type_map(rows, [])
    assert "block:*geom:panel01" not in mapped


def test_similar_score_alone_is_not_a_single_suggestion():
    square = [(0, 0, 8, 0), (8, 0, 8, 8), (8, 8, 0, 8), (0, 8, 0, 0)]
    almost = [(0, 0, 8, 0), (8, 0, 8, 8), (8, 8, 0, 8), (0, 8, 1, 0)]
    other = [(1, 0, 8, 0), (8, 0, 8, 8), (8, 8, 1, 8), (1, 8, 1, 0)]
    result = suggest_similar(
        square,
        [
            (_entry("block:1e", "light.point", "block:*geom:a"), almost),
            (_entry("block:21e", "fire.call_point", "block:*geom:b"), other),
        ],
    )
    assert result is None or result[0] == "geometry_similar_conflict"


def test_legend_disagreement_blocks_the_exact_hash_suggestion():
    detection = _detection("block:LU24", "block:*geom:samehash")
    annotate_exact_hash_suggestions(
        [detection],
        [_entry("block:1e", "light.point", "block:*geom:samehash")],
        {"block:*geom:samehash": ("light.pendant", "low")},
    )
    assert detection.typeKey is None
    assert "geometry_same_conflict" in detection.reasons
    assert {item.typeKey for item in detection.geometryCandidates} == {"light.point", "light.pendant"}
