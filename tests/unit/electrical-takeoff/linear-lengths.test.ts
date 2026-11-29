import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { takeoffJobs, takeoffLinear } from '@drizzle/schema';
import { exportTakeoffBoqXlsx } from '@/modules/electrical-takeoff/application/export-xlsx';
import { ingestWorkerResult, listLinearForJob } from '@/modules/electrical-takeoff/data/takeoff.repository';
import {
  TAKEOFF_CONTRACT_VERSION,
  type WorkerLinear,
  type WorkerResult,
} from '@/modules/electrical-takeoff/domain/contracts';
import { computeBoq } from '@/modules/electrical-takeoff/domain/boq-engine';
import { BOQ_WARNING_SCALE_UNVERIFIED } from '@/modules/electrical-takeoff/domain/boq-warnings';
import { loadDefaultCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import { applyEdits } from '@/modules/electrical-takeoff/domain/edits';
import {
  applyLinearEdits,
  confirmedLinearIds,
  isLegendLinearHold,
  linearForBoq,
} from '@/modules/electrical-takeoff/domain/linear';
import { DEFAULT_RULE_SET } from '@/modules/electrical-takeoff/domain/measurement';
import { linearRun, sheetDto } from './domain/fixtures';
import { linearOverlayVisible, strokeLinearOverlay } from '@/modules/electrical-takeoff/ui/viewer/linear-overlay';

const catalog = loadDefaultCatalog();

function boqFor(linear: readonly WorkerLinear[], state: 'draft' | 'approved' = 'draft') {
  return computeBoq({
    detections: [],
    sheets: [
      sheetDto({
        sheetKey: 'p1',
        scale: { ratio: null, metersPerPreviewPx: null, verified: linear.every((item) => item.scaleVerified), source: 'none' },
      }),
    ],
    areas: [],
    catalog,
    ruleSet: DEFAULT_RULE_SET,
    linear,
    state,
  });
}

type MemoryRow = Record<string, unknown>;

type MemoryDb = {
  select: () => {
    from: (table: object) => {
      where: () => Promise<MemoryRow[]> & { limit: (count: number) => Promise<MemoryRow[]> };
    };
  };
  execute: () => Promise<void>;
  insert: (table: object) => { values: (rows: MemoryRow | MemoryRow[]) => Promise<void> };
  delete: () => { where: () => Promise<void> };
  update: () => { set: () => { where: () => Promise<void> } };
  transaction: (run: (tx: MemoryDb) => Promise<void>) => Promise<void>;
};

function memoryDb(): MemoryDb {
  const tables = new Map<object, MemoryRow[]>();
  tables.set(takeoffJobs, [{ ingested: null }]);
  const api: MemoryDb = {
    select() {
      return {
        from(table: object) {
          return {
            where() {
              const rows = tables.get(table) ?? [];
              const promise = Promise.resolve(rows);
              return Object.assign(promise, {
                limit: async (count: number) => rows.slice(0, count),
              });
            },
          };
        },
      };
    },
    async execute() {
      return undefined;
    },
    insert(table: object) {
      return {
        async values(rows: MemoryRow | MemoryRow[]) {
          const list = Array.isArray(rows) ? rows : [rows];
          const current = tables.get(table) ?? [];
          current.push(...list);
          tables.set(table, current);
        },
      };
    },
    delete() {
      return { where: async () => undefined };
    },
    update() {
      return { set: () => ({ where: async () => undefined }) };
    },
    async transaction(run) {
      await run(api);
    },
  };
  return api;
}

function workerResult(linear: WorkerLinear[]): WorkerResult {
  return {
    contractVersion: TAKEOFF_CONTRACT_VERSION,
    jobId: 'job-1',
    status: 'succeeded',
    startedAtIso: '2026-11-28T00:00:00.000Z',
    finishedAtIso: '2026-11-28T00:01:00.000Z',
    engineVersions: {},
    sheets: [],
    detections: [],
    legend: [],
    linear,
    warnings: [],
    errors: [],
    stats: {},
  };
}

describe('linear ingest', () => {
  it('persists unique runs and lists them back', async () => {
    const db = memoryDb();
    const first = linearRun(true);
    const second: WorkerLinear = { ...first, id: 'lin-2', lengthMeters: 4 };
    await ingestWorkerResult(
      db as never,
      'org-1',
      'project-1',
      'analysis-1',
      'job-1',
      workerResult([first, first, second]),
    );
    const listed = await listLinearForJob(db as never, 'org-1', 'job-1');
    expect(listed.map((item) => item.id).sort()).toEqual(['lin-1', 'lin-2']);
    expect(listed.find((item) => item.id === 'lin-1')?.lengthMeters).toBe(12.5);
    expect(listed.find((item) => item.id === 'lin-2')?.lengthMeters).toBe(4);
    const stored = await db.select().from(takeoffLinear).where();
    expect(stored).toHaveLength(2);
    expect(stored.every((row) => row.linearKey && row.payload)).toBe(true);
  });
});

describe('analysis view linear bill of quantities', () => {
  it('adds a metre line when the scale is verified', () => {
    const boq = boqFor(linearForBoq([linearRun(true)], []));
    const line = boq.lines.find((item) => item.lineKind === 'length');
    expect(line?.unit).toBe('מ"א');
    expect(line?.quantity).toBe(12.5);
    expect(line?.typeKey).toBe('linear.conduit');
  });

  it('warns and omits metres when the scale is not verified, including an approved bill', () => {
    for (const state of ['draft', 'approved'] as const) {
      const boq = boqFor(linearForBoq([linearRun(false)], []), state);
      expect(boq.lines.some((item) => item.lineKind === 'length')).toBe(false);
      expect(boq.warnings).toContain(BOQ_WARNING_SCALE_UNVERIFIED);
    }
  });

  it('keeps a user-typed length out of the bill until the run scale is verified', () => {
    const raw = linearRun(false);
    const edits = [{ op: 'set_linear_length' as const, linearId: raw.id, lengthMeters: 8 }];
    const shown = applyLinearEdits([raw], edits);
    expect(shown[0]?.lengthMeters).toBe(8);
    expect(shown[0]?.scaleVerified).toBe(false);
    const boq = boqFor(linearForBoq([raw], edits), 'approved');
    expect(boq.lines.some((item) => item.lineKind === 'length')).toBe(false);
  });

  it('uses a user-typed length when the scale is already verified', () => {
    const raw = linearRun(true);
    const edits = [{ op: 'set_linear_length' as const, linearId: raw.id, lengthMeters: 3 }];
    const boq = boqFor(linearForBoq([raw], edits));
    expect(boq.lines.find((item) => item.lineKind === 'length')?.quantity).toBe(3);
  });

  it('drops an excluded run and does not warn about its scale', () => {
    const raw = linearRun(false);
    const boq = boqFor(
      linearForBoq([raw], [{ op: 'set_linear_excluded', linearId: raw.id, excluded: true }]),
      'approved',
    );
    expect(boq.lines.some((item) => item.lineKind === 'length')).toBe(false);
    expect(boq.warnings).not.toContain(BOQ_WARNING_SCALE_UNVERIFIED);
  });

  it('does not turn a legend cable hold into metres', () => {
    const hold: WorkerLinear = { ...linearRun(true), typeKey: null, lengthMeters: null };
    const boq = boqFor(linearForBoq([hold], []));
    expect(boq.lines.some((item) => item.lineKind === 'length')).toBe(false);
    expect(boq.warnings).not.toContain(BOQ_WARNING_SCALE_UNVERIFIED);
  });

  it('does not let a typed length unlock a legend cable hold', () => {
    const hold: WorkerLinear = { ...linearRun(true), typeKey: null, lengthMeters: null };
    const boq = boqFor(
      linearForBoq([hold], [{ op: 'set_linear_length', linearId: hold.id, lengthMeters: 12 }]),
      'approved',
    );
    expect(boq.lines.some((item) => item.lineKind === 'length')).toBe(false);
  });

  it('records confirm without inventing metres', () => {
    const raw = linearRun(false);
    const edits = [{ op: 'confirm_linear' as const, linearIds: [raw.id] }];
    expect(confirmedLinearIds(edits)).toEqual([raw.id]);
    const boq = boqFor(linearForBoq([raw], edits), 'approved');
    expect(boq.lines.some((item) => item.lineKind === 'length')).toBe(false);
  });

  it('measures tray and conduit only when scale is verified', () => {
    const tray: WorkerLinear = {
      ...linearRun(true),
      id: 'lin-tray',
      typeKey: 'linear.tray',
      lengthMeters: 18,
    };
    const conduit: WorkerLinear = {
      ...linearRun(true),
      id: 'lin-conduit',
      typeKey: 'linear.conduit',
      lengthMeters: 6.2,
    };
    const boq = boqFor(linearForBoq([tray, conduit], []));
    const metres = boq.lines.filter((item) => item.lineKind === 'length' && item.quantity > 0);
    expect(metres.map((item) => item.typeKey).sort()).toEqual(['linear.conduit', 'linear.tray']);
    expect(metres.every((item) => item.unit === 'מ"א')).toBe(true);
  });

  it('does not invent metres for unscaled 3096-style tray layers (Trafo package naming only)', () => {
    const unscaledTray: WorkerLinear = {
      id: 'layout:BEZEQ#L52',
      sheetKey: 'layout:BEZEQ',
      fileId: 'f-3096',
      layer: 'S EL TRAY',
      typeKey: null,
      points: [
        [0, 0],
        [120, 0],
      ],
      lengthMeters: null,
      lengthPreviewPx: 120,
      scaleVerified: false,
    };
    expect(isLegendLinearHold(unscaledTray)).toBe(false);
    const boq = boqFor(linearForBoq([unscaledTray], []), 'approved');
    expect(boq.lines.some((item) => item.lineKind === 'length')).toBe(false);
    expect(boq.lines.some((item) => (item.quantity ?? 0) > 0 && item.unit === 'מ"א')).toBe(false);
  });

  it('exports length_m as the summary quantity column when verified metres exist', async () => {
    const linear = linearForBoq([linearRun(true)], []);
    const boq = boqFor(linear, 'approved');
    const lengthLine = boq.lines.find((item) => item.lineKind === 'length');
    expect(lengthLine?.quantity).toBe(12.5);
    const buf = await exportTakeoffBoqXlsx({
      title: 'אורכים',
      boq,
      catalog,
      detections: applyEdits([], []),
      sheets: [sheetDto({ sheetKey: 'p1' })],
      approvedAtIso: new Date().toISOString(),
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const sheet = wb.getWorksheet('סיכום כתב כמויות');
    const rows: Array<{ unit: string; quantity: unknown }> = [];
    sheet?.eachRow((row, index) => {
      if (index === 1) return;
      rows.push({ unit: String(row.getCell(3).value ?? ''), quantity: row.getCell(4).value });
    });
    const metreRow = rows.find((row) => row.unit === 'מ"א');
    expect(metreRow?.quantity).toBe(12.5);
  });
});

describe('linear overlay', () => {
  it('does not throw when there are no runs', () => {
    const calls: string[] = [];
    const ctx = {
      beginPath: () => calls.push('begin'),
      moveTo: () => calls.push('move'),
      lineTo: () => calls.push('line'),
      stroke: () => calls.push('stroke'),
    };
    expect(strokeLinearOverlay(ctx, [], () => [0, 0])).toBe('drawn');
    expect(calls).toEqual([]);
  });

  it('hides the overlay when drawing throws and leaves the caller to keep marks', () => {
    const ctx = {
      beginPath: () => undefined,
      moveTo: () => {
        throw new Error('overlay failed');
      },
      lineTo: () => undefined,
      stroke: () => undefined,
    };
    expect(
      strokeLinearOverlay(ctx, [{ points: [[0, 0], [10, 0]] }], () => [1, 2]),
    ).toBe('hidden');
    expect(linearOverlayVisible({ featureEnabled: true, drawFailed: true, userHidden: false })).toBe(false);
    expect(linearOverlayVisible({ featureEnabled: false, drawFailed: false, userHidden: false })).toBe(false);
    expect(linearOverlayVisible({ featureEnabled: true, drawFailed: false, userHidden: false })).toBe(true);
  });
});
