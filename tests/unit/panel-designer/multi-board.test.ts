import { describe, expect, it } from 'vitest';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { applyControlTemplate, controlPages, controlSheetViews } from '@/modules/panel-designer/domain/control-templates';
import { activeBoard, boqLines, parsePanelDocument } from '@/modules/panel-designer/domain/document';
import { addEmptyBoard, deleteBoard, duplicateTypical, feedTree, selectBoard, setBoardFeed } from '@/modules/panel-designer/domain/multi-board';

function empty() {
  return emptyPanelDocument({ name: 'דירה', kind: 'apartment', rows: 3, modules: 18, fields: 1 });
}

describe('several boards in one document', () => {
  it('keeps an older document on the first board and adds, copies, and feeds without a schema change', () => {
    const saved = empty();
    const opened = parsePanelDocument(JSON.parse(JSON.stringify(saved)));
    expect(activeBoard(opened).id).toBe(saved.boards[0]!.id);
    const added = addEmptyBoard(opened, 'לוח קומה');
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.document.boards).toHaveLength(2);
    expect(added.document.schemaVersion).toBe(1);
    expect(activeBoard(added.document).name).toBe('לוח קומה');
    const back = selectBoard(added.document, opened.boards[0]!.id);
    expect(back.ok && activeBoard(back.document).name).toBe('דירה');
    const copies = duplicateTypical(added.document, ['דירה 1', 'דירה 2'], opened.boards[0]!.id);
    expect(copies.ok).toBe(true);
    if (!copies.ok) return;
    expect(copies.document.boards.map((board) => board.name)).toEqual(['דירה', 'לוח קומה', 'דירה 1', 'דירה 2']);
    const child = copies.document.boards[2]!.id;
    const parent = copies.document.boards[1]!.id;
    const fed = setBoardFeed(copies.document, child, parent);
    expect(fed.ok).toBe(true);
    if (!fed.ok) return;
    expect(feedTree(fed.document).find((node) => node.id === child)?.fedFromBoardId).toBe(parent);
    const cycle = setBoardFeed(fed.document, parent, child);
    expect(cycle.ok).toBe(false);
    const removed = deleteBoard(fed.document, child);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.document.boards.some((board) => board.id === opened.boards[0]!.id)).toBe(true);
    expect(deleteBoard({ ...removed.document, boards: removed.document.boards.slice(0, 1) }, removed.document.boards[0]!.id).ok).toBe(false);
  });

  it('places a draft control composition with dashed lines and no power feed', () => {
    const placed = applyControlTemplate(empty(), 'shabbat-lighting');
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const board = activeBoard(placed.document);
    expect(board.devices).toHaveLength(5);
    expect(board.links.filter((link) => link.role === 'power')).toHaveLength(0);
    expect(board.links.filter((link) => link.draft)).toHaveLength(5);
    expect(board.links.every((link) => link.note && !link.note.includes('A1'))).toBe(true);
    expect(board.circuits[0]?.kind).toBe('control');
    expect(board.circuits[0]?.description).toContain('טיוטה');
    expect(board.sheets?.[0]?.draft).toBe(true);
    const sheet = controlSheetViews(placed.document)[0];
    expect(sheet?.devices).toHaveLength(5);
    expect(sheet?.sourceNote).toContain('ElectroPanel');
    const page = controlPages(placed.document)[0];
    expect(page?.marks.some((mark) => mark.t === 'line' && mark.dash)).toBe(true);
    expect(page?.marks.some((mark) => mark.t === 'text' && mark.text.includes('לא מאומתת'))).toBe(true);
    expect(boqLines(placed.document, board.id)).toHaveLength(4);
    expect(boqLines(placed.document).reduce((sum, line) => sum + line.quantity, 0)).toBe(5);
  });
});
