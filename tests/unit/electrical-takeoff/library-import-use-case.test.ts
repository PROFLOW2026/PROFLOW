import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isOccurrenceEligibleForAutoConfirm } from '@/modules/electrical-takeoff/domain/eligibility';
import { skipAmbiguousForLibraryMatch } from '@/modules/electrical-takeoff/domain/library-queue-eligibility';
import { isUnknownPlannerKey, normalizePlannerKey } from '@/modules/electrical-takeoff/domain/planner-key';
import {
  buildProposedBlockLibraryRow,
  isCatalogAssignedTypeKey,
  isWorkerAutoMatchLibraryStatus,
  shouldSkipReteachOfVerifiedBlock,
  UNCLASSIFIED_LIBRARY_TYPE_KEY,
} from '@/modules/electrical-takeoff/domain/library';
import { resolveTakeoffPermissions } from '@/modules/electrical-takeoff/domain/permissions';
import { effFromWorker, workerDet } from './domain/fixtures';

const repoRoot = join(import.meta.dirname, '../../..');
const HASH = 'block:*geom:aaaaaaaaaaaaaaaa';

describe('library import domain', () => {
  it('rejects unknown planner keys before import', () => {
    expect(isUnknownPlannerKey(normalizePlannerKey('unknown'))).toBe(true);
    expect(isUnknownPlannerKey(normalizePlannerKey('my-office'))).toBe(false);
  });

  it('builds proposed DWG rows with geometryHash and unclassified type', () => {
    const row = buildProposedBlockLibraryRow({
      plannerKey: 'brandeis',
      proposal: {
        signature: 'block:t20',
        geometryHash: HASH,
        label: 'T20',
        blockName: 'T20',
        attrTags: ['TAG'],
      },
    });
    expect(row.typeKey).toBe(UNCLASSIFIED_LIBRARY_TYPE_KEY);
    expect(isCatalogAssignedTypeKey(row.typeKey)).toBe(false);
    expect(row.geometryHash.length).toBeGreaterThan(8);
    expect(row.attrFingerprint).toBe('TAG');
  });

  it('allows only verified rows for worker auto-match', () => {
    expect(isWorkerAutoMatchLibraryStatus('verified')).toBe(true);
    expect(isWorkerAutoMatchLibraryStatus('proposed')).toBe(false);
    expect(isWorkerAutoMatchLibraryStatus('unverified')).toBe(false);
  });

  it('skips re-teach of verified blocks and re-imports unverified or proposed', () => {
    const existing = [
      { signature: 'block:t20', verificationStatus: 'verified' as const, retiredAt: null },
      { signature: 'block:t21', verificationStatus: 'proposed' as const, retiredAt: null },
    ];
    expect(shouldSkipReteachOfVerifiedBlock(existing, 'block:t20')).toBe(true);
    expect(shouldSkipReteachOfVerifiedBlock(existing, 'block:t21')).toBe(false);
    expect(shouldSkipReteachOfVerifiedBlock(existing, 'block:other')).toBe(false);
  });

  it('does not auto-confirm on name-only; geometryHash must match the verified library row', () => {
    const detection = effFromWorker(
      workerDet({
        id: 'd1',
        sheetKey: 'p1',
        source: 'dwg',
        signature: 'block:t20',
        typeKey: 'power.socket.single',
        classifiedBy: 'library',
      }),
      {
        classifiedBy: 'library',
        typeKey: 'power.socket.single',
        signature: 'block:t20',
        geometryHash: undefined,
        attrPresence: 'not_applicable',
        dynamicPresence: 'not_applicable',
        innerLeafCount: 1,
        installStatus: 'new',
        paperSpace: false,
        status: 'suggested',
        reasons: [],
      },
    );
    const nameOnly = isOccurrenceEligibleForAutoConfirm(detection, {
      libraryVerified: true,
      libraryGeometryHash: HASH,
      officeKnown: true,
      conversionIntegrity: 'ok',
      sheetAnalyzedFull: true,
    });
    expect(nameOnly.eligible).toBe(false);
    expect(nameOnly.blockers).toContain('geometry_hash_missing');

    const mismatch = isOccurrenceEligibleForAutoConfirm(
      { ...detection, geometryHash: 'block:*geom:bbbbbbbbbbbbbbbb' },
      {
        libraryVerified: true,
        libraryGeometryHash: HASH,
        officeKnown: true,
        conversionIntegrity: 'ok',
        sheetAnalyzedFull: true,
      },
    );
    expect(mismatch.eligible).toBe(false);
    expect(mismatch.blockers).toContain('geometry_hash_mismatch');

    expect(skipAmbiguousForLibraryMatch({ classifiedBy: 'library', typeKey: 'power.socket.single', geometryHash: undefined })).toBe(
      false,
    );
    expect(skipAmbiguousForLibraryMatch({ classifiedBy: 'library', typeKey: 'power.socket.single', geometryHash: HASH })).toBe(true);
  });

  it('library import persists proposed rows; analysis save defaults unverified', () => {
    const importSrc = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/application/library-import.ts'), 'utf8');
    expect(importSrc).toMatch(/verificationStatus:\s*'proposed'/);
    expect(importSrc).toMatch(/shouldSkipReteachOfVerifiedBlock/);
    expect(importSrc).toMatch(/PERMISSIONS\.TAKEOFF_LIBRARY_MANAGE/);
    expect(importSrc).toMatch(/isCatalogAssignedTypeKey\(row\.typeKey\)/);
    expect(importSrc).toMatch(/export async function assignLibraryTypesUseCase/);
    expect(importSrc).toMatch(/importSource/);
    expect(importSrc).toMatch(/learnedFromKindOriginal|learnedFromKind:/);
    expect(importSrc).not.toMatch(/employeeApp/);
    expect(importSrc).not.toMatch(/surface\s*===\s*'external'/);
    const repoSrc = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/data/takeoff.repository.ts'), 'utf8');
    const upsert = repoSrc.slice(repoSrc.indexOf('export async function upsertLibraryEntry'));
    expect(upsert).toMatch(/verificationStatus:\s*row\.verificationStatus\s*\?\?\s*'unverified'/);
    expect(repoSrc).toMatch(/typeKey} <> 'unknown.unclassified'/);
    expect(repoSrc).toMatch(/export async function assignLibraryEntryType/);
    expect(repoSrc).toMatch(/learnedFromKindOriginal/);
  });

  it('listLibrary queries organizationId and plannerKey for office isolation', () => {
    const repoSrc = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/data/takeoff.repository.ts'), 'utf8');
    const listFn = repoSrc.slice(repoSrc.indexOf('export async function listLibrary'));
    expect(listFn).toMatch(/eq\(takeoffPlannerSymbolLibrary\.organizationId,\s*organizationId\)/);
    expect(listFn).toMatch(/eq\(takeoffPlannerSymbolLibrary\.plannerKey,\s*plannerKey\)/);
  });

  it('grants library manage from permission facts, not from employeeApp or external surface', () => {
    const facts = {
      persistenceMode: 'persistent' as const,
      canPickFromProjectCloud: false,
      canView: true,
      canManage: true,
      canApprove: false,
      canManageLibrary: true,
      analysisApproved: false,
    };
    expect(resolveTakeoffPermissions({ ...facts, external: false }).canManageLibrary).toBe(true);
    expect(resolveTakeoffPermissions({ ...facts, external: true }).canManageLibrary).toBe(true);
    expect(resolveTakeoffPermissions({ ...facts, external: true, canManageLibrary: false }).canManageLibrary).toBe(false);
  });
});