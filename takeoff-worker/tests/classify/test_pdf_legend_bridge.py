from takeoff_worker.classify.pdf_legend_bridge import _dwg_block_index
from takeoff_worker.models import WorkerLegendEntry


def test_dwg_block_index_uses_raw_or_decoded_text_not_tag_text() -> None:
    row = WorkerLegendEntry(
        key="block:SO1",
        fileId="f1",
        signature="block:SO1",
        signatureKind="dwg-block",
        rawText="שקע יחיד",
        decodedText="שקע יחיד",
        typeKey="power.socket.single",
    )
    idx = _dwg_block_index([row])
    assert idx["so1"] is row
    assert idx["שקע יחיד"] is row