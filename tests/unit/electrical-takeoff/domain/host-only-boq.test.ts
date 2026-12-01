import { describe, expect, it } from 'vitest';

import { computeBoq } from '@/modules/electrical-takeoff/domain/boq-engine';
import { BOQ_WARNING_HOST_FILE_ONLY } from '@/modules/electrical-takeoff/domain/boq-warnings';
import { loadDefaultCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import { evaluateCompletenessLayers } from '@/modules/electrical-takeoff/domain/completeness-layers';
import { deriveNeedsReview } from '@/modules/electrical-takeoff/domain/edits';
import { DEFAULT_RULE_SET } from '@/modules/electrical-takeoff/domain/measurement';
import { canApproveManuallyAfterReview } from '@/modules/electrical-takeoff/domain/produce-fail-closed';
import { sheetDto, workerDet } from './fixtures';
import { applyEdits } from '@/modules/electrical-takeoff/domain/edits';

const catalog = loadDefaultCatalog();

describe('host-only BOQ vs viewer XREF', () => {
  it('does not hold review or manual approve on xref_missing once the type is classified', () => {
    expect(
      deriveNeedsReview({
        reasons: ['xref_missing'],
        confidence: 'high',
        typeKey: 'power.socket.single',
        status: 'suggested',
        userChangedType: false,
        classifiedBy: 'legend_text',
      }),
    ).toBe(false);

    const detections = applyEdits(
      [
        workerDet({
          id: 'host-1',
          sheetKey: 'layout:F0',
          typeKey: 'power.socket.single',
          classifiedBy: 'legend_text',
          confidence: 'high',
          reasons: ['xref_missing'],
        }),
      ],
      [],
    );
    expect(detections[0]?.needsReview).toBe(false);
    expect(
      canApproveManuallyAfterReview({
        unclassifiedCount: 0,
        needsReviewCount: detections.filter((row) => row.needsReview).length,
        planReviewConfirmed: true,
        hasQuantityLine: true,
      }),
    ).toBe(true);
  });

  it('does not block technical completeness when backgrounds are listed', () => {
    const snapshot = evaluateCompletenessLayers({
      conversionIntegrity: 'ok',
      conversionDropCount: 0,
      sourcesScanned: ['model', 'viewports', 'paper'],
      sheets: [{ analyzed: 'full', xrefsMissing: [{ name: 'arch.dwg' }], included: true }],
      detections: [],
      verifiedLibraryPresent: false,
      linearIngestEnabled: false,
      templateRequiresLengths: false,
      autoConfirmEnabled: false,
    });
    expect(snapshot.technical).toBe('green');
  });

  it('states that the BOQ is host-file only when xref refs are present', () => {
    const boq = computeBoq({
      detections: applyEdits(
        [
          workerDet({
            id: 'host-1',
            sheetKey: 'layout:F0',
            typeKey: 'power.socket.single',
            classifiedBy: 'legend_text',
            confidence: 'high',
            reasons: [],
          }),
        ],
        [],
      ),
      sheets: [
        sheetDto({
          sheetKey: 'layout:F0',
          name: 'F0',
          kind: 'dwg_layout',
          xrefRefs: [{ name: 'arch.dwg', loaded: false }],
        }),
      ],
      areas: [],
      catalog,
      ruleSet: DEFAULT_RULE_SET,
      linear: [],
      state: 'draft',
    });
    expect(boq.warnings).toContain(BOQ_WARNING_HOST_FILE_ONLY);
    expect(boq.warnings.some((line) => line.includes('חסר קובץ ייחוס'))).toBe(false);
  });
});
