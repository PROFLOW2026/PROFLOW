import { describe, expect, it } from 'vitest';
import { buildGeometryProposals, classificationSource } from '@/modules/electrical-takeoff/domain/geometry-proposals';

const library = [
  { signature: 'block:1e', geometryHash: 'block:*geom:light', typeKey: 'light.point', label: '1e', verificationStatus: 'verified' as const },
  { signature: 'block:galay teura', geometryHash: 'block:*geom:shared', typeKey: 'custom.lighting.a', label: 'גלאי תאורה', verificationStatus: 'verified' as const },
  { signature: 'block:network', geometryHash: 'block:*geom:shared', typeKey: 'comm.wifi_ap', label: 'network', verificationStatus: 'verified' as const },
];

describe('buildGeometryProposals', () => {
  it('offers one meaning when the hash matches a single library entry and the name differs', () => {
    const proposals = buildGeometryProposals(
      [{ signature: 'block:LU24', rawClass: 'LU24', geometryHash: 'block:*geom:light', classifiedBy: 'none', typeKey: null }],
      library,
    );
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ kind: 'same_geometry', occurrences: 1, blockName: 'LU24' });
    expect(proposals[0]?.candidates.map((candidate) => candidate.typeKey)).toEqual(['light.point']);
  });

  it('keeps every meaning when one hash belongs to two library types', () => {
    const proposals = buildGeometryProposals(
      Array.from({ length: 3 }, () => ({
        signature: 'block:TRH',
        rawClass: 'TRH',
        geometryHash: 'block:*geom:shared',
        classifiedBy: 'none',
        typeKey: null,
      })),
      library,
    );
    expect(proposals[0]?.kind).toBe('conflict');
    expect(proposals[0]?.occurrences).toBe(3);
    expect(proposals[0]?.candidates.map((candidate) => candidate.typeKey).sort()).toEqual(['comm.wifi_ap', 'custom.lighting.a']);
  });

  it('does not propose a block whose name already matches the library', () => {
    const proposals = buildGeometryProposals(
      [{ signature: 'block:1e', rawClass: '1e', geometryHash: 'block:*geom:other', classifiedBy: 'none', typeKey: null }],
      library,
    );
    expect(proposals).toEqual([]);
  });

  it('shows a conflict when the current legend disagrees with the one library meaning', () => {
    const proposals = buildGeometryProposals(
      [{
        signature: 'block:LU24',
        rawClass: 'LU24',
        geometryHash: 'block:*geom:light',
        classifiedBy: 'none',
        typeKey: null,
        reasons: ['geometry_same_conflict'],
        geometryCandidates: [
          { signature: 'block:1e', typeKey: 'light.point' },
          { signature: 'legend', typeKey: 'light.pendant' },
        ],
      }],
      library,
    );
    expect(proposals[0]?.kind).toBe('conflict');
    expect(proposals[0]?.candidates.map((candidate) => candidate.typeKey).sort()).toEqual(['light.pendant', 'light.point']);
  });

  it('does not treat a suggestion as an existing classification', () => {
    const [proposal] = buildGeometryProposals(
      [{ signature: 'block:LU24', rawClass: 'LU24', geometryHash: 'block:*geom:light', classifiedBy: 'none', typeKey: null }],
      library,
    );
    expect(classificationSource({ classifiedBy: 'none', typeKey: null, signature: 'block:LU24' }, library, proposal)).toBe('same_geometry');
    expect(classificationSource({ classifiedBy: 'library', typeKey: 'light.point', signature: 'block:1e' }, library, undefined)).toBe('library');
    expect(classificationSource({ classifiedBy: 'library', typeKey: 'light.point', signature: 'block:LU24' }, library, undefined)).toBe('alias');
  });
});
