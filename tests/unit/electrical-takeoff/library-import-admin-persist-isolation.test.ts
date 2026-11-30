import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shouldSkipReteachOfVerifiedBlock } from '@/modules/electrical-takeoff/domain/library';

const repoRoot = join(import.meta.dirname, '../../..');

function src(rel: string) {
  return readFileSync(join(repoRoot, rel), 'utf8');
}

describe('library import getAdminDb persist isolation', () => {
  it('persists inside withTransaction(getAdminDb()) using the job organizationId only', () => {
    const persist = src('src/modules/electrical-takeoff/application/library-import.ts');
    expect(persist).toMatch(/withTransaction\(getAdminDb\(\)/);
    const fn = persist.slice(persist.indexOf('export async function persistLibraryImportProposals'));
    expect(fn).toMatch(/organizationId:\s*context\.organizationId/);
    expect(fn).not.toMatch(/req\.body\.organizationId/);
    const rows = persist.slice(persist.indexOf('async function persistProposedRows'));
    expect(rows).toMatch(/listLibrary\(context\.db,\s*context\.organizationId,\s*planner\)/);
    expect(rows).toMatch(/findOfficeIdByPlannerKey\(context\.db,\s*context\.organizationId,\s*planner\)/);
    expect(rows).toMatch(/organizationId:\s*context\.organizationId/);
  });

  it('callback route authenticates the hashed token before persist and 404s unknown jobs', () => {
    const route = src('src/modules/electrical-takeoff/routes.ts');
    const handler = route.slice(route.indexOf('export async function handleLibraryImportWorker'));
    expect(handler).toMatch(/loadLibraryImportMeta\(organizationId,\s*jobId\)/);
    expect(handler).toMatch(/if \(!meta\) return new Response\(null, \{ status: 404 \}\)/);
    expect(handler).toMatch(/libraryImportTokenMatches\(meta,\s*bearer\(request\)\)/);
    expect(handler).toMatch(/status: 401/);
    expect(handler.indexOf('libraryImportTokenMatches')).toBeLessThan(handler.indexOf('applyLibraryImportResult'));
  });

  it('ignores a second or late result after persist, and does not reteach verified knowledge', () => {
    const job = src('src/modules/electrical-takeoff/application/library-import-job.ts');
    const persistIfNeeded = job.slice(job.indexOf('async function persistIfNeeded'));
    expect(persistIfNeeded).toMatch(/if \(meta\.persisted\) return meta;/);
    expect(persistIfNeeded).toMatch(/persistLibraryImportProposals\(/);
    expect(persistIfNeeded).toMatch(/organizationId:\s*meta\.organizationId/);
    expect(job).toMatch(/meta\.persisted = true/);
    const existing = [
      { signature: 'block:t20', verificationStatus: 'verified' as const, retiredAt: null },
      { signature: 'block:t21', verificationStatus: 'proposed' as const, retiredAt: null },
    ];
    expect(shouldSkipReteachOfVerifiedBlock(existing, 'block:t20')).toBe(true);
    expect(shouldSkipReteachOfVerifiedBlock(existing, 'block:t21')).toBe(false);
  });

  it('compares hashed callback tokens and rejects empty tokens', () => {
    const job = src('src/modules/electrical-takeoff/application/library-import-job.ts');
    expect(job).toMatch(/export function libraryImportTokenMatches/);
    expect(job).toMatch(/Boolean\(token\) && hashToken\(token\) === meta\.tokenHash/);
  });
});
