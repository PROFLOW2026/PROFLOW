import { describe, expect, it } from 'vitest';

import { isApprovedQuantityAllowed } from '@/modules/electrical-takeoff/domain/counting-policy';
import {
  isOccurrenceEligibleForAutoConfirm,
  shouldSkipAmbiguousGroup,
  type EligibilityContext,
} from '@/modules/electrical-takeoff/domain/eligibility';
import type { EffectiveDetection } from '@/modules/electrical-takeoff/domain/contracts';
import { effFromWorker, workerDet } from './fixtures';

const HASH = 'block:*geom:aaaaaaaaaaaaaaaa';

function ready(extra?: Partial<EffectiveDetection>): EffectiveDetection {
  return effFromWorker(
    workerDet({
      id: 'd1',
      sheetKey: 'p1',
      source: 'dwg',
      typeKey: 'power.socket.single',
      classifiedBy: 'library',
      confidence: 'none',
    }),
    {
      classifiedBy: 'library',
      typeKey: 'power.socket.single',
      confidence: 'none',
      geometryHash: HASH,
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
    sheetAnalyzedFull: true,
    ...extra,
  };
}

describe('auto-confirm eligibility', () => {
  it('accepts a verified library match even when confidence is none', () => {
    const result = isOccurrenceEligibleForAutoConfirm(ready(), ctx());
    expect(result.eligible).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(shouldSkipAmbiguousGroup(ready(), result.eligible)).toBe(true);
    expect(shouldSkipAmbiguousGroup({ classifiedBy: 'legend_text' }, true)).toBe(false);
    expect(shouldSkipAmbiguousGroup({ classifiedBy: 'library' }, false)).toBe(false);
  });

  it('rejects confidence-only classification', () => {
    const result = isOccurrenceEligibleForAutoConfirm(
      ready({ classifiedBy: 'legend_text', confidence: 'high', geometryHash: undefined }),
      ctx(),
    );
    expect(result.eligible).toBe(false);
    expect(result.blockers).toContain('not_library_classified');
  });

  it('rejects a missing geometry hash', () => {
    const result = isOccurrenceEligibleForAutoConfirm(ready({ geometryHash: undefined }), ctx());
    expect(result.eligible).toBe(false);
    expect(result.blockers).toContain('geometry_hash_missing');
  });

  it('rejects an unverified library row', () => {
    const result = isOccurrenceEligibleForAutoConfirm(ready(), ctx({ libraryVerified: false }));
    expect(result.eligible).toBe(false);
    expect(result.blockers).toContain('library_not_verified');
  });

  it('rejects an unknown office', () => {
    const result = isOccurrenceEligibleForAutoConfirm(ready(), ctx({ officeKnown: false }));
    expect(result.eligible).toBe(false);
    expect(result.blockers).toContain('office_unknown');
  });

  it('blocks unreadable attributes and allows not_applicable and absent', () => {
    const unreadable = isOccurrenceEligibleForAutoConfirm(ready({ attrPresence: 'unreadable' }), ctx());
    expect(unreadable.eligible).toBe(false);
    expect(unreadable.blockers).toContain('attr_unreadable');

    const dynamic = isOccurrenceEligibleForAutoConfirm(ready({ dynamicPresence: 'unreadable' }), ctx());
    expect(dynamic.eligible).toBe(false);
    expect(dynamic.blockers).toContain('dynamic_unreadable');

    expect(isOccurrenceEligibleForAutoConfirm(ready({ attrPresence: 'not_applicable' }), ctx()).eligible).toBe(true);
    expect(isOccurrenceEligibleForAutoConfirm(ready({ attrPresence: 'absent', dynamicPresence: 'absent' }), ctx()).eligible).toBe(
      true,
    );
  });

  it('rejects a direct library-legend conflict', () => {
    const result = isOccurrenceEligibleForAutoConfirm(
      ready({ reasons: ['library_legend_direct_conflict'] }),
      ctx(),
    );
    expect(result.eligible).toBe(false);
    expect(result.blockers).toContain('library_legend_direct_conflict');
  });

  it('rejects a sticky user unconfirm', () => {
    const result = isOccurrenceEligibleForAutoConfirm(ready({ reasons: ['user_unconfirmed'] }), ctx());
    expect(result.eligible).toBe(false);
    expect(result.blockers).toContain('user_unconfirmed');
  });

  it('rejects inner leaves without a verified office split and keeps them off the approved BOQ', () => {
    const detection = ready({ innerLeafCount: 3 });
    const result = isOccurrenceEligibleForAutoConfirm(detection, ctx({ officeSplitRuleVerified: false }));
    expect(result.eligible).toBe(false);
    expect(result.blockers).toContain('inner_leaf_without_office_rule');
    expect(isApprovedQuantityAllowed(detection)).toBe(false);
    expect(isApprovedQuantityAllowed(detection, { officeSplitRuleVerified: true })).toBe(true);
  });
});
