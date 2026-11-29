import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { exportTakeoffBoqXlsx } from '@/modules/electrical-takeoff/application/export-xlsx';
import {
  eligibilityContextForDetection,
  libraryHashFromRow,
} from '@/modules/electrical-takeoff/application/completeness-view';
import { freezeApprovedBoq } from '@/modules/electrical-takeoff/domain/approved-boq';
import { computeBoq } from '@/modules/electrical-takeoff/domain/boq-engine';
import { loadDefaultCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import { applyEdits, deriveNeedsReview, detectionsBlockingApproveWithoutQueue } from '@/modules/electrical-takeoff/domain/edits';
import {
  isOccurrenceEligibleForAutoConfirm,
  rowEligibleApartFromConversion,
  type EligibilityContext,
} from '@/modules/electrical-takeoff/domain/eligibility';
import { buildExceptionQueue } from '@/modules/electrical-takeoff/domain/exception-queue';
import { findLibraryMatch } from '@/modules/electrical-takeoff/domain/library';
import { isEligibleLibrarySuggested } from '@/modules/electrical-takeoff/domain/library-queue-eligibility';
import { linearForBoq } from '@/modules/electrical-takeoff/domain/linear';
import { DEFAULT_RULE_SET } from '@/modules/electrical-takeoff/domain/measurement';
import { aliasTargetAllowed, assertLinkedSameOrgOffice } from '@/modules/electrical-takeoff/domain/org-office-isolation';
import { resolveTakeoffPermissions } from '@/modules/electrical-takeoff/domain/permissions';
import { plannerKeysMatch } from '@/modules/electrical-takeoff/domain/planner-key';
import { canApproveManuallyAfterReview, canProduceFinalBoq } from '@/modules/electrical-takeoff/domain/produce-fail-closed';
import { diffApprovedBoq } from '@/modules/electrical-takeoff/domain/revision-boq-diff';
import type { Boq, BoqLine, EffectiveDetection } from '@/modules/electrical-takeoff/domain/contracts';
import { effFromWorker, linearRun, sheetDto, workerDet } from './fixtures';

const HASH = 'block:*geom:aaaaaaaaaaaaaaaa';
const OTHER_HASH = 'block:*geom:bbbbbbbbbbbbbbbb';
const catalog = loadDefaultCatalog();

function ready(extra?: Partial<EffectiveDetection>): EffectiveDetection {
  return effFromWorker(
    workerDet({
      id: 'd1',
      sheetKey: 'p1',
      source: 'dwg',
      typeKey: 'power.socket.single',
      classifiedBy: 'library',
      confidence: 'none',
      signature: 'block:socket',
      geometryHash: HASH,
    }),
    {
      classifiedBy: 'library',
      typeKey: 'power.socket.single',
      confidence: 'none',
      geometryHash: HASH,
      signature: 'block:socket',
      attrPresence: 'not_applicable',
      dynamicPresence: 'not_applicable',
      innerLeafCount: 1,
      installStatus: 'new',
      paperSpace: false,
      status: 'suggested',
      reasons: [],
      ...extra,
    },
  );
}

function ctx(extra?: Partial<EligibilityContext>): EligibilityContext {
  return {
    libraryVerified: true,
    libraryGeometryHash: HASH,
    officeKnown: true,
    officeSplitRuleVerified: false,
    conversionIntegrity: 'ok',
    conversionDropCount: 0,
    sheetAnalyzedFull: true,
    ...extra,
  };
}

function boqLine(overrides: Partial<BoqLine> & Pick<BoqLine, 'key' | 'quantity' | 'lineKind'>): BoqLine {
  return {
    typeKey: 'power.socket.single',
    label: 'שקע',
    category: 'power',
    unit: 'יח',
    floor: 'קומה 1',
    areaId: null,
    ruleId: 'count-each',
    detectionIds: [],
    breakdown: { high: 0, medium: 0, low: 0, unclassified: 0, userAdded: 0, userConfirmed: 0 },
    verified: true,
    excluded: false,
    ...overrides,
  };
}

function snapshotBoq(lines: BoqLine[]): Boq {
  return {
    lines,
    unclassifiedCount: 0,
    needsReviewCount: 0,
    completeness: {
      sheetsTotal: 1,
      sheetsFullyAnalyzed: 1,
      partialSheets: [],
      skippedSheets: [],
      xrefsMissing: [],
      scaleUnverifiedSheets: [],
    },
    warnings: [],
    state: 'approved',
  };
}

describe('Agent 6 QA invariants 2026-11-29', () => {
  describe('approve-queue alignment', () => {
    it('keeps a clean library+hash row off the queue so Approve after review is not silently blocked', () => {
      const worker = workerDet({
        id: 'clean-1',
        sheetKey: 'p1',
        source: 'dwg',
        typeKey: 'power.socket.single',
        classifiedBy: 'library',
        geometryHash: HASH,
        confidence: 'high',
        reasons: ['type_ambiguous'],
      });
      const [row] = applyEdits([worker], []);
      expect(row?.needsReview).toBe(false);
      expect(isEligibleLibrarySuggested(row!)).toBe(true);

      const queue = buildExceptionQueue({ detections: [row!], conversionIntegrity: 'ok' });
      expect(queue.some((item) => item.detectionId === row!.id)).toBe(false);
      expect(detectionsBlockingApproveWithoutQueue([row!], queue)).toEqual([]);
      expect(
        canApproveManuallyAfterReview({
          unclassifiedCount: 0,
          needsReviewCount: 0,
          planReviewConfirmed: true,
          hasQuantityLine: true,
        }),
      ).toBe(true);
    });

    it('silences type_ambiguous only when library geometryHash is present', () => {
      expect(
        deriveNeedsReview({
          reasons: ['type_ambiguous'],
          confidence: 'high',
          typeKey: 'power.socket.single',
          status: 'suggested',
          userChangedType: false,
          classifiedBy: 'library',
          geometryHash: HASH,
        }),
      ).toBe(false);
      expect(
        deriveNeedsReview({
          reasons: ['type_ambiguous'],
          confidence: 'high',
          typeKey: 'power.socket.single',
          status: 'suggested',
          userChangedType: false,
          classifiedBy: 'library',
        }),
      ).toBe(true);
    });
  });

  describe('eligibility vs conversionIntegrity', () => {
    it('blocks system confirm on unknown or lossy conversion while keeping the row eligible apart from conversion', () => {
      const row = ready();
      const unknown = isOccurrenceEligibleForAutoConfirm(row, ctx({ conversionIntegrity: 'unknown' }));
      const lossy = isOccurrenceEligibleForAutoConfirm(row, ctx({ conversionIntegrity: 'lossy' }));
      const ok = isOccurrenceEligibleForAutoConfirm(row, ctx({ conversionIntegrity: 'ok', conversionDropCount: 0 }));

      expect(unknown.eligible).toBe(false);
      expect(unknown.blockers).toContain('conversion_integrity');
      expect(lossy.eligible).toBe(false);
      expect(lossy.blockers).toContain('conversion_integrity');
      expect(ok.eligible).toBe(true);
      expect(rowEligibleApartFromConversion(row, ctx({ conversionIntegrity: 'unknown' }))).toBe(true);
      expect(rowEligibleApartFromConversion(row, ctx({ conversionIntegrity: 'lossy' }))).toBe(true);

      expect(
        canProduceFinalBoq({
          technical: 'green',
          identification: 'green',
          classification: 'green',
          quantities: 'green',
          autoConfirmEligible: 'green',
          finalProduce: 'green',
          conversionIntegrity: 'unknown',
          linearIngestEnabled: true,
          templateRequiresLengths: false,
          autoConfirmEnabled: false,
        }),
      ).toBe(false);
      expect(
        canApproveManuallyAfterReview({
          unclassifiedCount: 0,
          needsReviewCount: 0,
          planReviewConfirmed: true,
          hasQuantityLine: true,
        }),
      ).toBe(true);
    });
  });

  describe('library auto-match verified + geometryHash', () => {
    it('auto-confirms only a verified library row whose geometryHash matches', () => {
      const detection = ready();
      const verified = eligibilityContextForDetection(detection, {
        verifiedRows: [
          {
            verificationStatus: 'verified',
            geometryHash: HASH,
            signature: 'block:socket',
            typeKey: 'power.socket.single',
          },
        ],
        officeKnown: true,
        conversionIntegrity: 'ok',
        conversionDropCount: 0,
        sheetAnalyzedFull: true,
      });
      expect(libraryHashFromRow({ geometryHash: HASH })).toBe(HASH);
      expect(verified.libraryVerified).toBe(true);
      expect(verified.libraryGeometryHash).toBe(HASH);
      expect(isOccurrenceEligibleForAutoConfirm(detection, verified).eligible).toBe(true);

      const unverified = eligibilityContextForDetection(detection, {
        verifiedRows: [
          {
            verificationStatus: 'proposed',
            geometryHash: HASH,
            signature: 'block:socket',
            typeKey: 'power.socket.single',
          },
        ],
        officeKnown: true,
        conversionIntegrity: 'ok',
        conversionDropCount: 0,
        sheetAnalyzedFull: true,
      });
      expect(isOccurrenceEligibleForAutoConfirm(detection, unverified).eligible).toBe(false);
      expect(isOccurrenceEligibleForAutoConfirm(detection, unverified).blockers).toContain('library_not_verified');
    });
  });

  describe('no name-only confirm', () => {
    it('rejects a verified library hit matched only by block signature / name', () => {
      const nameOnly = ready({ geometryHash: undefined });
      const context = eligibilityContextForDetection(nameOnly, {
        verifiedRows: [
          {
            verificationStatus: 'verified',
            signature: 'block:socket',
            typeKey: 'power.socket.single',
            geometryHash: HASH,
          },
        ],
        officeKnown: true,
        conversionIntegrity: 'ok',
        conversionDropCount: 0,
        sheetAnalyzedFull: true,
      });
      const result = isOccurrenceEligibleForAutoConfirm(nameOnly, context);
      expect(result.eligible).toBe(false);
      expect(result.blockers).toContain('geometry_hash_missing');
    });

    it('rejects a signature match whose stored geometryHash disagrees', () => {
      const detection = ready({ geometryHash: HASH });
      const context = eligibilityContextForDetection(detection, {
        verifiedRows: [
          {
            verificationStatus: 'verified',
            signature: 'block:socket',
            typeKey: 'power.socket.single',
            geometryHash: OTHER_HASH,
          },
        ],
        officeKnown: true,
        conversionIntegrity: 'ok',
        conversionDropCount: 0,
        sheetAnalyzedFull: true,
      });
      const result = isOccurrenceEligibleForAutoConfirm(detection, context);
      expect(result.eligible).toBe(false);
      expect(result.blockers).toContain('geometry_hash_mismatch');
    });
  });

  describe('exception queue', () => {
    it('emits one plan-level conversion exception and keeps eligible library rows out', () => {
      const eligible = ready({ id: 'lib-1' });
      const unclassified = ready({
        id: 'u-1',
        typeKey: null,
        classifiedBy: 'none',
        geometryHash: undefined,
        reasons: ['unclassified'],
      });
      const queue = buildExceptionQueue({
        detections: [eligible, unclassified],
        eligibleIds: new Set([eligible.id]),
        conversionIntegrity: 'lossy',
      });
      expect(queue.filter((item) => item.kind === 'conversion')).toHaveLength(1);
      expect(queue.filter((item) => item.kind === 'conversion')[0]?.detectionId).toBeUndefined();
      expect(queue.some((item) => item.detectionId === eligible.id)).toBe(false);
      expect(queue.some((item) => item.detectionId === unclassified.id && item.kind === 'unclassified')).toBe(true);
    });
  });

  describe('lengths', () => {
    it('omits metres from the approved bill until scale is verified', () => {
      const unscaled = linearForBoq(
        [linearRun(false)],
        [{ op: 'set_linear_length', linearId: 'lin-1', lengthMeters: 8 }],
      );
      const scaled = linearForBoq(
        [linearRun(true)],
        [{ op: 'set_linear_length', linearId: 'lin-1', lengthMeters: 3 }],
      );
      const unscaledBoq = computeBoq({
        detections: [],
        sheets: [sheetDto({ sheetKey: 'p1', scale: { ratio: null, metersPerPreviewPx: null, verified: false, source: 'none' } })],
        areas: [],
        catalog,
        ruleSet: DEFAULT_RULE_SET,
        linear: unscaled,
        state: 'approved',
      });
      const scaledBoq = computeBoq({
        detections: [],
        sheets: [sheetDto({ sheetKey: 'p1' })],
        areas: [],
        catalog,
        ruleSet: DEFAULT_RULE_SET,
        linear: scaled,
        state: 'draft',
      });
      expect(unscaled[0]?.lengthMeters).toBeNull();
      expect(unscaledBoq.lines.some((line) => line.lineKind === 'length')).toBe(false);
      expect(scaledBoq.lines.find((line) => line.lineKind === 'length')?.quantity).toBe(3);
    });
  });

  describe('export snapshot', () => {
    it('exports frozen approved quantities, not a live catalog recompute', async () => {
      const historic = snapshotBoq([
        boqLine({ key: 'device_count|power.socket.single|קומה 1||count-each', quantity: 7, lineKind: 'device_count' }),
      ]);
      const live = snapshotBoq([
        boqLine({
          key: 'device_count|power.socket.single|קומה 1||count-each',
          quantity: 99,
          lineKind: 'device_count',
          label: 'שם חי',
        }),
      ]);
      const frozen = freezeApprovedBoq(historic, live);
      expect(frozen.lines[0]?.quantity).toBe(7);
      expect(frozen.lines[0]?.label).toBe('שקע');

      const buf = await exportTakeoffBoqXlsx({
        title: 'ייצוא אישור',
        boq: frozen,
        catalog,
        detections: [],
        sheets: [sheetDto({ sheetKey: 'p1' })],
      });
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as unknown as Parameters<typeof wb.xlsx.load>[0]);
      const summary = wb.getWorksheet('סיכום כתב כמויות');
      expect(summary).toBeDefined();
      const quantities: number[] = [];
      summary!.eachRow((row) => {
        const cell = row.getCell(4).value;
        if (typeof cell === 'number') quantities.push(cell);
      });
      expect(quantities).toContain(7);
      expect(quantities).not.toContain(99);
    });
  });

  describe('revisions restore', () => {
    it('diffs historic vs current from boq_json and still restores when library_snapshot is empty', () => {
      const previous = snapshotBoq([
        boqLine({ key: 'device_count|power.socket.single|קומה 1||count-each', quantity: 3, lineKind: 'device_count' }),
        boqLine({
          key: 'length|linear.tray|קומה 1||linear',
          quantity: 12.5,
          lineKind: 'length',
          typeKey: 'linear.tray',
          category: 'conduit_tray',
          unit: 'מ"א',
        }),
      ]);
      const next = snapshotBoq([
        boqLine({ key: 'device_count|power.socket.single|קומה 1||count-each', quantity: 5, lineKind: 'device_count' }),
        boqLine({
          key: 'length|linear.tray|קומה 1||linear',
          quantity: 14,
          lineKind: 'length',
          typeKey: 'linear.tray',
          category: 'conduit_tray',
          unit: 'מ"א',
        }),
      ]);
      const rows = diffApprovedBoq(previous, next);
      expect(rows.map((row) => row.kind).sort()).toEqual(['length_changed', 'qty_changed']);

      const live = snapshotBoq([
        boqLine({
          key: 'device_count|power.socket.single|קומה 1||count-each',
          quantity: 99,
          lineKind: 'device_count',
          label: 'שם חי',
        }),
      ]);
      const restored = freezeApprovedBoq(previous, live);
      expect(restored.lines[0]?.quantity).toBe(3);
      expect(restored.lines[0]?.label).toBe('שקע');
      expect(restored.state).toBe('approved');
    });
  });

  describe('org isolation in domain resolvers', () => {
    it('rejects cross-org and cross-office alias / parent links', () => {
      const officeA = { organizationId: 'org-1', officeId: 'off-1' };
      expect(aliasTargetAllowed({ alias: officeA, target: officeA })).toBe(true);
      expect(aliasTargetAllowed({ alias: officeA, target: { organizationId: 'org-2', officeId: 'off-1' } })).toBe(false);
      expect(aliasTargetAllowed({ alias: officeA, target: { organizationId: 'org-1', officeId: 'off-2' } })).toBe(false);
      expect(assertLinkedSameOrgOffice(officeA, { organizationId: 'org-2', officeId: 'off-1' })).toBe(false);
    });

    it('scopes library lookup by planner key, not by matching signature alone', () => {
      const entry = {
        id: 'lib-1',
        plannerKey: 'office-a',
        signatureKind: 'dwg-block' as const,
        signature: 'block:socket',
        typeKey: 'power.socket.single',
        geometryHash: HASH,
      };
      expect(findLibraryMatch([entry], 'office-a', { signature: 'block:socket', signatureKind: 'dwg-block' })?.id).toBe(
        'lib-1',
      );
      expect(findLibraryMatch([entry], 'office-b', { signature: 'block:socket', signatureKind: 'dwg-block' })).toBeNull();
      expect(plannerKeysMatch('Office A', 'office-a')).toBe(true);
    });

    it('does not grant contractor capabilities from app type; same facts yield the same surface', () => {
      const facts = {
        canView: true,
        canManage: true,
        canApprove: false,
        canManageLibrary: false,
        analysisApproved: false,
        persistenceMode: 'persistent' as const,
        canPickFromProjectCloud: false,
      };
      const internal = resolveTakeoffPermissions({ ...facts, external: false });
      const contractor = resolveTakeoffPermissions({ ...facts, external: true });
      expect(internal).toEqual(contractor);
      expect(internal.canApprove).toBe(false);
      expect(internal.canManageLibrary).toBe(false);
    });
  });
});
