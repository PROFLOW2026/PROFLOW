import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { applyControlTemplate } from '@/modules/panel-designer/domain/control-templates';
import { renderPanelDxf } from '@/modules/panel-designer/domain/dxf';

interface Group {
  readonly code: string;
  readonly value: string;
}

interface ReadEntity {
  readonly type: string;
  readonly groups: readonly Group[];
}

function groupsOf(dxf: string): Group[] {
  const lines = dxf.split(/\r?\n/);
  const groups: Group[] = [];
  for (let index = 0; index + 1 < lines.length; index += 2) {
    groups.push({ code: (lines[index] ?? '').trim(), value: lines[index + 1] ?? '' });
  }
  return groups;
}

function first(entity: ReadEntity, code: string): string | undefined {
  return entity.groups.find((group) => group.code === code)?.value;
}

function entitiesIn(groups: readonly Group[], startName: string, endName: string): ReadEntity[] {
  const entities: ReadEntity[] = [];
  let inside = false;
  let current: { type: string; groups: Group[] } | null = null;
  for (const group of groups) {
    if (group.code === '0' && group.value === 'SECTION') continue;
    if (group.code === '2' && group.value === startName) {
      inside = true;
      continue;
    }
    if (!inside) continue;
    if (group.code === '0' && group.value === endName) break;
    if (group.code === '0' && group.value !== 'VERTEX' && group.value !== 'SEQEND') {
      if (current) entities.push(current);
      current = { type: group.value, groups: [] };
      continue;
    }
    current?.groups.push(group);
  }
  if (current) entities.push(current);
  return entities;
}

function readDxf(dxf: string) {
  const groups = groupsOf(dxf);
  const model = entitiesIn(groups, 'ENTITIES', 'ENDSEC').filter((entity) => entity.type !== 'ENDBLK');
  const blockRecords = entitiesIn(groups, 'BLOCKS', 'ENDSEC');
  const blocks = new Map<string, ReadEntity[]>();
  let name = '';
  let bucket: ReadEntity[] = [];
  for (const entity of blockRecords) {
    if (entity.type === 'BLOCK') {
      if (name) blocks.set(name, bucket);
      name = first(entity, '2') ?? '';
      bucket = [];
      continue;
    }
    if (entity.type === 'ENDBLK') {
      if (name) blocks.set(name, bucket);
      name = '';
      bucket = [];
      continue;
    }
    bucket.push(entity);
  }
  const textOf = (entity: ReadEntity) => entity.groups.filter((group) => group.code === '1').map((group) => group.value).join('');
  const texts = model.filter((entity) => entity.type === 'MTEXT').map(textOf);
  const company = model.find((entity) => entity.type === 'MTEXT' && textOf(entity).includes('חברה לדוגמה'));
  const layers = groups.filter((group, index) => group.code === '2' && groups[index - 1]?.code === '0' && groups[index - 1]?.value === 'LAYER').map((group) => group.value);
  let blockLines = 0;
  let blockGeom = 0;
  for (const [blockName, contents] of blocks) {
    if (blockName.startsWith('*')) continue;
    blockLines += contents.filter((entity) => entity.type === 'LINE').length;
    blockGeom += contents.filter((entity) => entity.type === 'LINE' || entity.type === 'ARC' || entity.type === 'CIRCLE').length;
  }
  return {
    lines: model.filter((entity) => entity.type === 'LINE').length,
    inserts: model.filter((entity) => entity.type === 'INSERT').length,
    mtexts: texts.length,
    texts,
    company: company ? [Math.round(Number(first(company, '10'))), Math.round(Number(first(company, '20')))] as const : null,
    blockLines,
    blockGeom,
    layers,
    dashed: model.filter((entity) => entity.type === 'LINE' && first(entity, '6') === 'DASHED').length,
  };
}

function ezdxfAgrees(file: string, expected: { lines: number; inserts: number; mtexts: number; dashed?: number }): void {
  const probe = spawnSync('python', ['-c', 'import ezdxf'], { encoding: 'utf8' });
  if (probe.status !== 0) return;
  const read = spawnSync('python', ['-c', `
import json, sys, ezdxf
doc = ezdxf.readfile(sys.argv[1])
msp = doc.modelspace()
block_lines = 0
block_geom = 0
for block in doc.blocks:
    if block.name.startswith('*'):
        continue
    block_lines += len(list(block.query('LINE')))
    block_geom += len(list(block.query('LINE'))) + len(list(block.query('ARC'))) + len(list(block.query('CIRCLE')))
print(json.dumps({
  'lines': len(list(msp.query('LINE'))),
  'inserts': len(list(msp.query('INSERT'))),
  'mtexts': len(list(msp.query('MTEXT'))),
  'dashed': len([e for e in msp.query('LINE') if e.dxf.linetype == 'DASHED']),
  'blockLines': block_lines,
  'blockGeom': block_geom,
}))
`, file], { encoding: 'utf8' });
  expect(read.status, read.stderr).toBe(0);
  const parsed = JSON.parse(read.stdout) as { lines: number; inserts: number; mtexts: number; dashed: number; blockLines: number; blockGeom: number };
  expect(parsed.lines).toBe(expected.lines);
  expect(parsed.inserts).toBe(expected.inserts);
  expect(parsed.mtexts).toBe(expected.mtexts);
  if (expected.dashed != null) expect(parsed.dashed).toBe(expected.dashed);
}

describe('panel DXF round trip', () => {
  it('reopens the sheet with Hebrew text, lines, arcs and symbol blocks', () => {
    const dxf = renderPanelDxf(apartmentBoardDocument(), 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    expect(dxf).toContain('AC1024');
    const dir = mkdtempSync(join(tmpdir(), 'panel-dxf-'));
    const file = join(dir, 'front.dxf');
    writeFileSync(file, dxf, 'utf8');
    const parsed = readDxf(dxf);
    const written = (name: string) => dxf.split(`\n0\n${name}\n`).length - 1;
    expect(parsed.lines + parsed.blockLines).toBe(written('LINE'));
    expect(parsed.inserts).toBe(written('INSERT'));
    expect(parsed.mtexts).toBe(written('MTEXT'));
    expect(parsed.lines).toBeGreaterThan(10);
    expect(parsed.inserts).toBeGreaterThan(0);
    expect(parsed.blockGeom).toBeGreaterThan(parsed.blockLines);
    expect(parsed.layers).toEqual(expect.arrayContaining(['FRAME', 'WIRE', 'TEXT', 'SYMBOL']));
    expect(parsed.texts.join('\n')).toContain('חברה לדוגמה');
    expect(parsed.texts.join('\n')).toContain('חזית לוח');
    expect(parsed.company).toEqual([1161, 86]);
    ezdxfAgrees(file, parsed);
  });

  it('reopens a draft control line and keeps the unverified Hebrew note', () => {
    const placed = applyControlTemplate(emptyPanelDocument({ name: 'פיקוד', kind: 'lighting', rows: 2, modules: 18, fields: 1 }), 'shabbat-lighting');
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const dxf = renderPanelDxf(placed.document, 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    const parsed = readDxf(dxf);
    expect(parsed.dashed).toBeGreaterThan(0);
    expect(parsed.texts.join('\n')).toContain('טיוטה לא מאומתת');
    const dir = mkdtempSync(join(tmpdir(), 'panel-dxf-control-'));
    const file = join(dir, 'control.dxf');
    writeFileSync(file, dxf, 'utf8');
    ezdxfAgrees(file, { lines: parsed.lines, inserts: parsed.inserts, mtexts: parsed.mtexts, dashed: parsed.dashed });
  });
});
