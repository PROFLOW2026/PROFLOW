import { describe, expect, it } from 'vitest';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { emptyPanelDocument, resizeCabinet } from '@/modules/panel-designer/domain/cabinet';
import {
  addFeedLink,
  boqLines,
  commitHistory,
  deleteDevice,
  duplicateDevice,
  historyFrom,
  moveDevice,
  parsePanelDocument,
  placeDevice,
  redoHistory,
  setApproval,
  setPowerFeed,
  singleLine,
  structuralIssues,
  undoHistory,
  updateDevice,
} from '@/modules/panel-designer/domain/document';
import { extractedSymbols, geometryGroups, symbolStatus } from '@/modules/panel-designer/domain/library';
import { activeBoard } from '@/modules/panel-designer/domain/document';

describe('panel designer document', () => {
  it('builds an apartment board with twelve circuits from one model', () => {
    const document = apartmentBoardDocument();
    const board = activeBoard(document);
    expect(board.circuits).toHaveLength(12);
    expect(board.devices).toHaveLength(14);
    expect(structuralIssues(document)).toEqual([]);
    expect(singleLine(document).edges).toHaveLength(14);
    const lighting = boqLines(document).find((line) => line.amps === 10 && line.poles === 1);
    expect(lighting?.quantity).toBe(3);
    expect(lighting?.verified).toBe(false);
    expect(lighting?.widthSource).toBe('estimated');
  });

  it('keeps the front, single-line and quantities on the same rating', () => {
    const document = apartmentBoardDocument();
    const changed = updateDevice(document, 'dev-rcd', {
      rating: { ...activeBoard(document).devices[1]!.rating, residualMa: 100 },
    });
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    const device = activeBoard(changed.document).devices.find((item) => item.id === 'dev-rcd');
    const node = singleLine(changed.document).nodes.find((item) => item.id === 'dev-rcd');
    const line = boqLines(changed.document).find((item) => item.libraryItemId === '3PRCD');
    expect(device?.rating.residualMa).toBe(100);
    expect(node?.label).toContain('100mA');
    expect(line?.label).toContain('100mA');
  });

  it('rejects overlap and a device that feeds itself, and allows two power links', () => {
    const document = apartmentBoardDocument();
    const overlap = moveDevice(document, 'dev-q1', 'rail-a', 0);
    expect(overlap.ok).toBe(false);
    const self = addFeedLink(document, {
      fromId: 'dev-q1',
      fromKind: 'device',
      toDeviceId: 'dev-q1',
      role: 'power',
    });
    expect(self.ok).toBe(false);
    const second = addFeedLink(document, {
      fromId: 'dev-main',
      fromKind: 'device',
      toDeviceId: 'dev-q1',
      role: 'power',
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const feeds = activeBoard(second.document).links.filter((link) => link.toDeviceId === 'dev-q1' && link.role === 'power');
    expect(feeds).toHaveLength(2);
  });

  it('replaces the power parent without forbidding a second source in the model', () => {
    const document = apartmentBoardDocument();
    const moved = setPowerFeed(document, 'dev-q1', 'dev-main', 'device');
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const node = singleLine(moved.document).edges.find((edge) => edge.toId === 'dev-q1');
    expect(node?.fromId).toBe('dev-main');
  });

  it('removes a device from every projection and restores it with undo', () => {
    const document = apartmentBoardDocument();
    const removed = deleteDevice(document, 'dev-q12');
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(activeBoard(removed.document).devices.some((device) => device.id === 'dev-q12')).toBe(false);
    expect(singleLine(removed.document).nodes.some((node) => node.id === 'dev-q12')).toBe(false);
    expect(boqLines(removed.document).find((line) => line.amps === 10)?.quantity).toBe(2);
    const history = commitHistory(historyFrom(document), removed.document);
    const restored = undoHistory(history);
    expect(activeBoard(restored.present).devices.some((device) => device.id === 'dev-q12')).toBe(true);
    expect(redoHistory(restored).present).toEqual(removed.document);
  });

  it('duplicates a device onto a free module and keeps the schema', () => {
    const document = apartmentBoardDocument();
    const copy = duplicateDevice(document, 'dev-q12');
    expect(copy.ok).toBe(true);
    if (!copy.ok) return;
    expect(activeBoard(copy.document).devices.filter((device) => device.libraryItemId === '1X10A')).toHaveLength(4);
    expect(parsePanelDocument(JSON.parse(JSON.stringify(copy.document))).schemaVersion).toBe(1);
  });

  it('does not treat a shared geometry hash as approval', () => {
    const groups = geometryGroups();
    const shared = groups.find((group) => group.names.includes('contctor') && group.names.includes('TC'));
    expect(shared).toBeTruthy();
    const document = setApproval(apartmentBoardDocument(), 'contctor', 'approved');
    expect(symbolStatus(document, 'contctor')).toBe('approved');
    expect(symbolStatus(document, 'TC')).toBe('extracted');
    expect(extractedSymbols().length).toBeGreaterThan(50);
  });

  it('refuses a document without the schema version', () => {
    expect(() => parsePanelDocument({ name: 'x' })).toThrow('panel_schema_version');
  });

  it('places a symbol only when the rail has room', () => {
    const document = apartmentBoardDocument();
    const placed = placeDevice(document, {
      libraryItemId: 'phaseLED',
      poles: 1,
      widthModules: 1,
      railId: 'rail-b',
      description: 'נורית',
    });
    expect(placed.ok).toBe(true);
  });

  it('starts a new board empty and refuses to drop devices when the cabinet shrinks', () => {
    const empty = emptyPanelDocument({ name: 'חדש', kind: 'apartment', rows: 3, modules: 18, fields: 1 });
    expect(activeBoard(empty).devices).toHaveLength(0);
    expect(activeBoard(empty).circuits).toHaveLength(0);
    const shrunk = resizeCabinet(apartmentBoardDocument(), 1, 4, 1);
    expect(shrunk.ok).toBe(false);
    if (shrunk.ok) return;
    expect(activeBoard(shrunk.document).devices).toHaveLength(14);
  });

  it('groups identical equipment by rating and does not use a block name or a circuit title', () => {
    const lines = boqLines(apartmentBoardDocument());
    const twenty = lines.find((line) => line.amps === 20 && line.poles === 1);
    expect(twenty?.quantity).toBe(2);
    expect(twenty?.label).toContain('מא״ז');
    expect(twenty?.label).not.toContain('1X16A');
    expect(twenty?.label).not.toContain('דוד');
    expect(twenty?.tags).toEqual(['Q7', 'Q8']);
  });

  it('keeps the electrical feed when a device moves to another rail', () => {
    const document = apartmentBoardDocument();
    const moved = moveDevice(document, 'dev-q1', 'rail-b', 0);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    const feed = activeBoard(moved.document).links.find((link) => link.toDeviceId === 'dev-q1' && link.role === 'power');
    expect(feed?.fromId).toBe('dev-rcd');
    expect(activeBoard(moved.document).devices.find((device) => device.id === 'dev-q1')?.railId).toBe('rail-b');
  });
});
