import { describe, expect, it } from 'vitest';
import {
  libraryProposedCountFromResult,
  parseLibraryImportProposalList,
} from '@/modules/electrical-takeoff/application/library-import-proposals';

describe('library import proposal parse', () => {
  it('accepts worker snake_case artifact payload', () => {
    const rows = parseLibraryImportProposalList({
      proposals: [
        {
          file_id: '3643-el',
          block_name: 'M0',
          signature: 'block:m0',
          signature_kind: 'dwg-block',
          geometry_hash: 'abcdef0123456789',
          label: 'M0',
          attr_tags: ['TAG'],
        },
      ],
    });
    expect(rows).toEqual([
      {
        fileId: '3643-el',
        blockName: 'M0',
        signature: 'block:m0',
        signatureKind: 'dwg-block',
        geometryHash: 'abcdef0123456789',
        label: 'M0',
        attrTags: ['TAG'],
      },
    ]);
  });

  it('reads library_proposed_count from worker stats', () => {
    expect(libraryProposedCountFromResult({ stats: { library_proposed_count: 250 } })).toBe(250);
    expect(libraryProposedCountFromResult({ libraryProposals: [] })).toBe(0);
  });
});
