import { describe, expect, it } from 'vitest';

import { mayVerifyWithEmptyFingerprint, resolveAttrPresence } from '@/modules/electrical-takeoff/domain/attr-presence';
import { isApprovedQuantityAllowed, isBoqLineCountable } from '@/modules/electrical-takeoff/domain/counting-policy';
import { canInsertAdditionalActiveRowOnLegacyKey } from '@/modules/electrical-takeoff/domain/library-write-compat';
import { approvedQuantityForMultiAccessory } from '@/modules/electrical-takeoff/domain/multi-accessory-policy';
import { aliasTargetAllowed } from '@/modules/electrical-takeoff/domain/org-office-isolation';
import { canProduceFinalBoq, rollbackDisablesSilentProduce } from '@/modules/electrical-takeoff/domain/produce-fail-closed';
import { effFromWorker, workerDet } from './fixtures';

describe('wave 0 locked contracts', () => {
  it('does not reject a plain block with empty fingerprint', () => {
    const attr = resolveAttrPresence({ attribsExpected: false, attribsExtracted: false, attribsUnreadable: false });
    expect(attr).toBe('not_applicable');
    expect(mayVerifyWithEmptyFingerprint(attr, 'not_applicable')).toBe(true);
  });

  it('blocks auto-verify when attributes exist but were unreadable', () => {
    const attr = resolveAttrPresence({ attribsExpected: true, attribsExtracted: false, attribsUnreadable: true });
    expect(attr).toBe('unreadable');
    expect(mayVerifyWithEmptyFingerprint(attr, 'not_applicable')).toBe(false);
  });

  it('forbids a second active library row on the legacy unique key', () => {
    expect(canInsertAdditionalActiveRowOnLegacyKey({ existingActiveCount: 1 })).toBe(false);
    expect(canInsertAdditionalActiveRowOnLegacyKey({ existingActiveCount: 0 })).toBe(true);
  });

  it('does not count an unresolved multi-accessory block as qty 1 on an approved BOQ', () => {
    expect(approvedQuantityForMultiAccessory({ innerLeafCount: 3, officeSplitRuleVerified: false })).toEqual({
      allowed: false,
      quantity: null,
    });
    const d = effFromWorker(workerDet({ id: 'm1', sheetKey: 'p1' }), { reasons: ['multi_accessory_unresolved'] });
    expect(isApprovedQuantityAllowed(d)).toBe(false);
    expect(isBoqLineCountable(d, 'approved')).toBe(false);
    expect(isBoqLineCountable(d, 'draft')).toBe(true);
  });

  it('does not count a paper-space insert as quantity on an approved BOQ', () => {
    const d = effFromWorker(workerDet({ id: 'p1', sheetKey: 'p1' }), { reasons: ['paper_space_insert'] });
    expect(isApprovedQuantityAllowed(d)).toBe(false);
    expect(isBoqLineCountable(d, 'approved')).toBe(false);
    expect(isBoqLineCountable(d, 'draft')).toBe(true);
  });

  it('rejects alias targets that cross organization or office', () => {
    const officeA = { organizationId: 'org-1', officeId: 'off-1' };
    expect(aliasTargetAllowed({ alias: officeA, target: officeA })).toBe(true);
    expect(aliasTargetAllowed({ alias: officeA, target: { organizationId: 'org-2', officeId: 'off-1' } })).toBe(false);
    expect(aliasTargetAllowed({ alias: officeA, target: { organizationId: 'org-1', officeId: 'off-2' } })).toBe(false);
  });

  it('blocks final produce when conversion integrity is unknown or a required length ingest is off', () => {
    const base = {
      technical: 'green' as const,
      identification: 'green' as const,
      classification: 'green' as const,
      quantities: 'green' as const,
      autoConfirmEligible: 'green' as const,
      finalProduce: 'green' as const,
      conversionIntegrity: 'ok' as const,
      linearIngestEnabled: true,
      templateRequiresLengths: true,
      autoConfirmEnabled: true,
    };
    expect(canProduceFinalBoq(base)).toBe(true);
    expect(canProduceFinalBoq({ ...base, conversionIntegrity: 'unknown' })).toBe(false);
    expect(
      rollbackDisablesSilentProduce({
        featureDisabled: 'linear',
        snapshot: { ...base, linearIngestEnabled: false },
      }),
    ).toBe(true);
  });
});
