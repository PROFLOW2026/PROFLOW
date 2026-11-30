import { describe, expect, it } from 'vitest';
import {
  detectionUsedOfficeLibrary,
  librarySnapshotRowMatchesDetection,
  stampLibraryEntryIds,
  usedLibrarySnapshot,
} from '@/modules/electrical-takeoff/domain/library-approval-snapshot';

const HASH = 'block:*geom:aaaaaaaa';

describe('library approval snapshot', () => {
  it('treats geometryHash alone as geometric identity, not library use', () => {
    expect(detectionUsedOfficeLibrary({ geometryHash: HASH })).toBe(false);
    expect(detectionUsedOfficeLibrary({ classifiedBy: 'none', geometryHash: HASH })).toBe(false);
    expect(detectionUsedOfficeLibrary({ classifiedBy: 'library', geometryHash: HASH })).toBe(true);
    expect(detectionUsedOfficeLibrary({ identitySource: 'library' })).toBe(true);
    expect(detectionUsedOfficeLibrary({ libraryEntryId: 'lib-1' })).toBe(true);
  });

  it('snapshots only library rows that a detection actually used', () => {
    const rows = [
      { id: 'lib-1', geometryHash: HASH, signature: 'block-a' },
      { id: 'lib-2', geometryHash: 'block:*geom:bbbbbbbb', signature: 'block-b' },
    ];
    expect(usedLibrarySnapshot(rows, [{ id: 'd1', geometryHash: HASH }])).toEqual([]);
    expect(usedLibrarySnapshot(rows, [{ id: 'd1', classifiedBy: 'library', geometryHash: HASH }])).toEqual([rows[0]]);
  });

  it('stamps the matching library row id onto a library-classified detection', () => {
    const stamped = stampLibraryEntryIds(
      [{ id: 'd1', classifiedBy: 'library' as const, geometryHash: HASH, libraryEntryId: undefined }],
      [{ id: 'lib-1', geometryHash: HASH }],
    );
    expect(stamped[0]?.libraryEntryId).toBe('lib-1');
    expect(librarySnapshotRowMatchesDetection({ id: 'lib-1', geometryHash: HASH }, stamped[0]!)).toBe(true);
  });

  it('lets an explicit libraryEntryId win over a different row with the same geometryHash', () => {
    const detection = { id: 'd1', classifiedBy: 'library' as const, geometryHash: HASH, libraryEntryId: 'lib-1' };
    const sameHashOther = { id: 'lib-2', geometryHash: HASH, signature: 'block-a' };
    expect(librarySnapshotRowMatchesDetection(sameHashOther, detection)).toBe(false);
    expect(librarySnapshotRowMatchesDetection({ id: 'lib-1', geometryHash: 'block:*geom:otherhash' }, detection)).toBe(
      true,
    );
    expect(usedLibrarySnapshot([sameHashOther, { id: 'lib-1', geometryHash: HASH }], [detection])).toEqual([
      { id: 'lib-1', geometryHash: HASH },
    ]);
    expect(stampLibraryEntryIds([detection], [sameHashOther])[0]?.libraryEntryId).toBe('lib-1');
  });
});
