/**
 * Agent 10 — Wave 0 lock negative QA (independent from wave0-contracts.test.ts).
 * Regression guards for fail-closed / isolation contracts.
 */
import { describe, expect, it } from 'vitest';

import { mayVerifyWithEmptyFingerprint, resolveAttrPresence, resolveDynamicPresence } from '@/modules/electrical-takeoff/domain/attr-presence';
import { isBoqLineCountable } from '@/modules/electrical-takeoff/domain/counting-policy';
import { applyEdits } from '@/modules/electrical-takeoff/domain/edits';
import { canInsertAdditionalActiveRowOnLegacyKey } from '@/modules/electrical-takeoff/domain/library-write-compat';
import { aliasTargetAllowed } from '@/modules/electrical-takeoff/domain/org-office-isolation';
import { canProduceFinalBoq } from '@/modules/electrical-takeoff/domain/produce-fail-closed';

import { effFromWorker, workerDet } from './fixtures';

const greenProduceSnapshot = {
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

describe('QA wave 0 locks (negative)', () => {
  describe('legacy library unique', () => {
    it('refuses another active row when legacy key already has one active row', () => {
      expect(canInsertAdditionalActiveRowOnLegacyKey({ existingActiveCount: 1 })).toBe(false);
    });

    it('still refuses when more than one active row already exists', () => {
      expect(canInsertAdditionalActiveRowOnLegacyKey({ existingActiveCount: 2 })).toBe(false);
    });
  });

  describe('org / office alias isolation', () => {
    const officeA = { organizationId: 'org-1', officeId: 'off-1' };

    it('rejects alias target in a different organization', () => {
      expect(aliasTargetAllowed({ alias: officeA, target: { organizationId: 'org-2', officeId: 'off-1' } })).toBe(false);
    });

    it('rejects alias target in a different office within the same org', () => {
      expect(aliasTargetAllowed({ alias: officeA, target: { organizationId: 'org-1', officeId: 'off-2' } })).toBe(false);
    });
  });

  describe('multi-accessory counting', () => {
    const unresolvedMulti = effFromWorker(workerDet({ id: 'm-qa', sheetKey: 'p1' }), {
      reasons: ['multi_accessory_unresolved'],
    });

    it('does not count unresolved multi-accessory on an approved BOQ', () => {
      expect(isBoqLineCountable(unresolvedMulti, 'approved')).toBe(false);
    });

    it('still allows draft review counting for the same detection', () => {
      expect(isBoqLineCountable(unresolvedMulti, 'draft')).toBe(true);
    });
  });

  describe('final produce fail-closed', () => {
    it('blocks final produce when conversion integrity is unknown despite green gates', () => {
      expect(canProduceFinalBoq({ ...greenProduceSnapshot, conversionIntegrity: 'unknown' })).toBe(false);
    });
  });

  describe('applyEdits: sticky user unconfirm vs system confirm', () => {
    const base = [workerDet({ id: 'd-qa', sheetKey: 'p1' })];

    it('does not restore confirmed after system confirm following user unconfirm', () => {
      const out = applyEdits(base, [
        { op: 'confirm', detectionIds: ['d-qa'], actorType: 'system' },
        { op: 'unconfirm', detectionIds: ['d-qa'] },
        { op: 'confirm', detectionIds: ['d-qa'], actorType: 'system' },
      ]);
      const row = out.find((d) => d.id === 'd-qa');
      expect(row?.status).not.toBe('confirmed');
      expect(row?.status).toBe('suggested');
      expect(row?.reasons).toContain('user_unconfirmed');
    });
  });

  describe('empty fingerprint verification', () => {
    it('allows verify when attribute and dynamic presence are not_applicable', () => {
      const attr = resolveAttrPresence({ attribsExpected: false, attribsExtracted: false, attribsUnreadable: false });
      const dynamic = resolveDynamicPresence({ isDynamic: false, visibilityResolved: true, xdataMissing: false });
      expect(attr).toBe('not_applicable');
      expect(dynamic).toBe('not_applicable');
      expect(mayVerifyWithEmptyFingerprint(attr, dynamic)).toBe(true);
    });

    it('does not allow verify when attributes were unreadable even if dynamic is not_applicable', () => {
      const attr = resolveAttrPresence({ attribsExpected: true, attribsExtracted: false, attribsUnreadable: true });
      expect(mayVerifyWithEmptyFingerprint(attr, 'not_applicable')).toBe(false);
    });
  });
});