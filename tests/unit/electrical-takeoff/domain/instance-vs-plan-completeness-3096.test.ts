/**
 * 3096-EL (office): instance auto-match vs plan completeness under lossy conversion.
 * Evidence: takeoff-worker/.proof-run/dwg-office-result.json (2026-11-15 second pass)
 * and live worker run 2026-11-29 with geometry-hash library.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { eligibilityContextForDetection } from '@/modules/electrical-takeoff/application/completeness-view';
import { computeBoq } from '@/modules/electrical-takeoff/domain/boq-engine';
import { loadDefaultCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import { evaluateCompletenessLayers } from '@/modules/electrical-takeoff/domain/completeness-layers';
import type { EffectiveDetection, SheetDto, WorkerDetection, WorkerLinear } from '@/modules/electrical-takeoff/domain/contracts';
import { applyEdits } from '@/modules/electrical-takeoff/domain/edits';
import {
  isOccurrenceEligibleForAutoConfirm,
  rowEligibleApartFromConversion,
} from '@/modules/electrical-takeoff/domain/eligibility';
import { buildExceptionQueue } from '@/modules/electrical-takeoff/domain/exception-queue';
import { DEFAULT_RULE_SET } from '@/modules/electrical-takeoff/domain/measurement';
import { canApproveManuallyAfterReview, canProduceFinalBoq } from '@/modules/electrical-takeoff/domain/produce-fail-closed';
import { isEligibleLibrarySuggested } from '@/modules/electrical-takeoff/domain/library-queue-eligibility';

import { sheetDto } from './fixtures';

const repoRoot = join(import.meta.dirname, '../../../..');
const proofPath = join(repoRoot, 'takeoff-worker/.proof-run/dwg-office-result.json');
const workerRunPath = join(repoRoot, 'takeoff-worker/.proof-run/baseline-3096-library-2026-11-29.json');

const proof = JSON.parse(readFileSync(proofPath, 'utf8')) as {
  second: {
    detections: WorkerDetection[];
    sheets: SheetDto[];
    linear: WorkerLinear[];
    stats: Record<string, number>;
    warnings: { code: string }[];
  };
};

const workerEvidence = JSON.parse(readFileSync(workerRunPath, 'utf8')) as {
  library_geometry_hash_used: string;
  conversionIntegrity: 'lossy' | 'ok' | 'unknown';
  classified_library: number;
  pir_library_hits: number;
};

const GEOM_HASH = workerEvidence.library_geometry_hash_used;
const catalog = loadDefaultCatalog();

function sheetsFromWorker(): SheetDto[] {
  return proof.second.sheets.map((s, index) =>
    sheetDto({
      sheetKey: s.sheetKey,
      fileId: s.fileId,
      name: s.name,
      kind: s.kind as SheetDto['kind'],
      index: s.index ?? index,
      widthPx: s.widthPx,
      heightPx: s.heightPx,
      analyzed: s.analyzed,
      xrefsMissing: s.xrefsMissing ?? [],
      hiddenByLayers: s.hiddenByLayers ?? 0,
      scale: s.scale,
    }),
  );
}

function analyzeDetections(base: WorkerDetection[]) {
  const edited = applyEdits(base, []);
  const boq = computeBoq({
    detections: edited,
    workerDetections: base,
    sheets: sheetsFromWorker(),
    areas: [],
    catalog,
    ruleSet: DEFAULT_RULE_SET,
    linear: proof.second.linear,
    state: 'draft',
  });
  const libraryCount = edited.filter((d) => d.classifiedBy === 'library').length;
  const needsReviewCount = edited.filter((d) => d.needsReview).length;
  const queue = buildExceptionQueue({
    detections: edited,
    linear: proof.second.linear,
    conversionIntegrity: 'lossy',
    conversionDropCount: null,
  });
  return { edited, boq, libraryCount, needsReviewCount, queue };
}

/** applyEdits does not copy worker installStatus; overlay models enriched effective rows. */
function enrichLibraryForEligibility(rows: EffectiveDetection[]): EffectiveDetection[] {
  return rows.map((d) =>
    d.classifiedBy === 'library' && d.geometryHash
      ? {
          ...d,
          installStatus: 'new' as const,
          attrPresence: 'not_applicable' as const,
          dynamicPresence: 'not_applicable' as const,
          innerLeafCount: 1,
        }
      : d,
  );
}

describe('3096-EL proof second pass (library signature only, no geometryHash)', () => {
  const base = proof.second.detections;
  const { edited, boq, libraryCount, needsReviewCount, queue } = analyzeDetections(base);

  it('matches historical worker library match count (25 pir blocks)', () => {
    expect(base.filter((d) => d.classifiedBy === 'library')).toHaveLength(25);
    expect(libraryCount).toBe(25);
    expect(base.filter((d) => d.classifiedBy === 'library' && d.reasons.includes('type_ambiguous'))).toHaveLength(25);
    expect(base.filter((d) => d.classifiedBy === 'library' && d.geometryHash)).toHaveLength(0);
  });

  it('keeps needsReview high because type_ambiguous remains without hash', () => {
    expect(needsReviewCount).toBeGreaterThan(20);
    expect(boq.needsReviewCount).toBe(needsReviewCount);
    expect(boq.unclassifiedCount).toBeGreaterThan(0);
  });

  it('blocks unattended produce and manual approve until review counts clear', () => {
    const completeness = evaluateCompletenessLayers({
      conversionIntegrity: 'lossy',
      conversionDropCount: null,
      sourcesScanned: ['model', 'viewports', 'paper'],
      sheets: sheetsFromWorker().map((s) => ({ analyzed: s.analyzed, xrefsMissing: s.xrefsMissing, included: true })),
      detections: edited,
      linearIngestEnabled: true,
      templateRequiresLengths: false,
      autoConfirmEnabled: false,
      verifiedLibraryPresent: true,
    });
    expect(canProduceFinalBoq(completeness)).toBe(false);
    expect(
      canApproveManuallyAfterReview({
        unclassifiedCount: boq.unclassifiedCount,
        needsReviewCount: boq.needsReviewCount,
        planReviewConfirmed: true,
        hasQuantityLine: boq.lines.some((l) => l.quantity > 0),
      }),
    ).toBe(false);
  });

  it('adds one plan-level conversion exception under lossy integrity', () => {
    const conversionItems = queue.filter((item) => item.kind === 'conversion');
    expect(conversionItems).toHaveLength(1);
    expect(conversionItems[0]?.detectionId).toBeUndefined();
    expect(queue.some((item) => item.kind === 'unclassified')).toBe(true);
  });
});

describe('3096-EL current-contract overlay (verified library + geometryHash)', () => {
  const overlaid: WorkerDetection[] = proof.second.detections.map((d) => {
    if (d.classifiedBy !== 'library' || !d.typeKey) return d;
    return {
      ...d,
      geometryHash: GEOM_HASH,
      reasons: d.reasons.filter((r) => r !== 'type_ambiguous'),
      installStatus: 'new' as const,
      attrPresence: 'not_applicable' as const,
      dynamicPresence: 'not_applicable' as const,
      innerLeafCount: 1,
    };
  });

  const { edited, boq, queue } = analyzeDetections(overlaid);
  const cleanLibrary = edited.filter(
    (d) => d.classifiedBy === 'library' && d.geometryHash === GEOM_HASH && d.reasons.length === 0,
  );

  it('documents live worker parity (geometry hash required for library match)', () => {
    expect(workerEvidence.conversionIntegrity).toBe('lossy');
    expect(workerEvidence.classified_library).toBe(22);
    expect(workerEvidence.pir_library_hits).toBe(22);
  });

  it('drops type_ambiguous needsReview on hash-stable library rows', () => {
    expect(cleanLibrary.length).toBeGreaterThan(20);
    expect(cleanLibrary.every((d) => !d.needsReview)).toBe(true);
    expect(cleanLibrary.every((d) => isEligibleLibrarySuggested(d))).toBe(true);
    expect(queue.filter((item) => item.kind === 'conversion')).toHaveLength(1);
    expect(queue.filter((item) => item.kind === 'conversion' && item.detectionId)).toHaveLength(0);
  });

  it('blocks auto-confirm on conversion while rows stay eligible apart from conversion', () => {
    const verifiedLibrary = [
      {
        verificationStatus: 'verified',
        signature: 'block:pir',
        typeKey: 'power.socket.single',
        geometryHash: GEOM_HASH,
      },
    ];
    const eligibleRows = enrichLibraryForEligibility(cleanLibrary);
    for (const row of eligibleRows.slice(0, 3)) {
      const ctx = eligibilityContextForDetection(row, {
        verifiedRows: verifiedLibrary,
        officeKnown: true,
        conversionIntegrity: 'lossy',
        conversionDropCount: null,
        sheetAnalyzedFull: true,
      });
      const auto = isOccurrenceEligibleForAutoConfirm(row, ctx);
      expect(auto.eligible).toBe(false);
      expect(auto.blockers).toContain('conversion_integrity');
      expect(rowEligibleApartFromConversion(row, ctx)).toBe(true);
    }
  });

  it('allows consultant approve after review when counts are clear, but not unattended produce', () => {
    const completenessLossy = evaluateCompletenessLayers({
      conversionIntegrity: 'lossy',
      conversionDropCount: null,
      sourcesScanned: ['model', 'viewports', 'paper'],
      sheets: sheetsFromWorker().map((s) => ({ analyzed: 'full', xrefsMissing: [], included: true })),
      detections: edited,
      linearIngestEnabled: true,
      templateRequiresLengths: false,
      autoConfirmEnabled: false,
      verifiedLibraryPresent: true,
    });
    expect(canProduceFinalBoq(completenessLossy)).toBe(false);
    expect(
      canApproveManuallyAfterReview({
        unclassifiedCount: 0,
        needsReviewCount: 0,
        planReviewConfirmed: true,
        hasQuantityLine: true,
      }),
    ).toBe(true);
    expect(boq.unclassifiedCount).toBeGreaterThan(0);
    expect(boq.needsReviewCount).toBeGreaterThan(0);
  });
});