import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { applyControlTemplate } from '@/modules/panel-designer/domain/control-templates';
import { renderPanelDxf } from '@/modules/panel-designer/domain/dxf';

describe('panel DXF round trip', () => {
  it('reopens in ezdxf with the Hebrew text, lines, arcs and symbol blocks', () => {
    const dxf = renderPanelDxf(apartmentBoardDocument(), 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    expect(dxf).toContain('AC1024');
    expect(dxf).toContain('חברה לדוגמה');
    const dir = mkdtempSync(join(tmpdir(), 'panel-dxf-'));
    const file = join(dir, 'front.dxf');
    writeFileSync(file, dxf, 'utf8');
    const read = spawnSync('python', ['-c', `
import json, sys, ezdxf
doc = ezdxf.readfile(sys.argv[1])
msp = doc.modelspace()
texts = []
company = None
for entity in msp.query('MTEXT'):
    value = entity.plain_text()
    texts.append(value)
    if company is None and 'חברה לדוגמה' in value:
        company = [round(entity.dxf.insert.x, 2), round(entity.dxf.insert.y, 2)]
geom = 0
block_lines = 0
named = []
for block in doc.blocks:
    if block.name.startswith('*'):
        continue
    named.append(block.name)
    block_lines += len(list(block.query('LINE')))
    geom += len(list(block.query('LINE'))) + len(list(block.query('ARC'))) + len(list(block.query('CIRCLE')))
print(json.dumps({
  'lines': len(list(msp.query('LINE'))),
  'arcs': len(list(msp.query('ARC'))) + len(list(msp.query('CIRCLE'))),
  'inserts': len(list(msp.query('INSERT'))),
  'mtexts': len(texts),
  'texts': texts,
  'company': company,
  'blocks': named,
  'blockLines': block_lines,
  'blockGeom': geom,
  'layers': [layer.dxf.name for layer in doc.layers],
}, ensure_ascii=False))
`, file], { encoding: 'utf8' });
    expect(read.status, read.stderr).toBe(0);
    const parsed = JSON.parse(read.stdout) as {
      lines: number;
      arcs: number;
      inserts: number;
      mtexts: number;
      texts: string[];
      company: [number, number] | null;
      blocks: string[];
      blockLines: number;
      blockGeom: number;
      layers: string[];
    };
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
  });

  it('reopens a draft control line and keeps the unverified Hebrew note', () => {
    const placed = applyControlTemplate(emptyPanelDocument({ name: 'פיקוד', kind: 'lighting', rows: 2, modules: 18, fields: 1 }), 'shabbat-lighting');
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    const dxf = renderPanelDxf(placed.document, 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    expect(dxf).toContain('DASHED');
    expect(dxf).toContain('טיוטה לא מאומתת');
    const dir = mkdtempSync(join(tmpdir(), 'panel-dxf-control-'));
    const file = join(dir, 'control.dxf');
    writeFileSync(file, dxf, 'utf8');
    const read = spawnSync('python', ['-c', `
import json, sys, ezdxf
doc = ezdxf.readfile(sys.argv[1])
texts = [entity.plain_text() for entity in doc.modelspace().query('MTEXT')]
dashed = [entity for entity in doc.modelspace().query('LINE') if entity.dxf.linetype == 'DASHED']
print(json.dumps({'texts': texts, 'dashed': len(dashed)}, ensure_ascii=False))
`, file], { encoding: 'utf8' });
    expect(read.status, read.stderr).toBe(0);
    const parsed = JSON.parse(read.stdout) as { texts: string[]; dashed: number };
    expect(parsed.dashed).toBeGreaterThan(0);
    expect(parsed.texts.join('\n')).toContain('טיוטה לא מאומתת');
  });
});
