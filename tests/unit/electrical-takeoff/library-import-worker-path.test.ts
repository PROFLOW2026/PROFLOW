import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = join(import.meta.dirname, '../../..');

describe('library import worker path', () => {
  it('does not spawn Python from the Next.js library-import scan', () => {
    const scan = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/application/library-import-scan.ts'),
      'utf8',
    );
    expect(scan).not.toMatch(/spawn\(/);
    expect(scan).not.toMatch(/PYTHONPATH/);
    expect(scan).not.toMatch(/library_import\.py/);
    expect(scan).toContain('scanLibraryProposalsViaWorker');
  });

  it('dispatches purpose library_import and polls the worker job', () => {
    const job = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/application/library-import-job.ts'),
      'utf8',
    );
    expect(job).toContain("purpose: 'library_import'");
    expect(job).toContain('getJob');
    expect(job).toContain('startLibraryImportJob');
    expect(job).toContain('LIBRARY_IMPORT_PART_BYTES');
    expect(job).toContain('recoverUnpersistedLibraryImport');
    expect(job).not.toMatch(/spawn\(/);
    expect(job).not.toMatch(/tmpdir/);
  });

  it('persists proposals inside an admin transaction, not a pooled ROLLBACK', () => {
    const source = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/application/library-import.ts'),
      'utf8',
    );
    expect(source).toContain('withTransaction(getAdminDb()');
    expect(source).not.toMatch(/sql`ROLLBACK`/);
  });
});
