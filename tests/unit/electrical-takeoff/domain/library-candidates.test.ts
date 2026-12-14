import { describe, expect, it } from 'vitest';
import { buildLibraryRecovery, type LibraryRecoveryInstance } from '@/modules/electrical-takeoff/domain/library-candidates';

function row(overrides: Partial<LibraryRecoveryInstance> & Pick<LibraryRecoveryInstance, 'id' | 'blockName'>): LibraryRecoveryInstance {
  return {
    signature: `block:${overrides.blockName.toLowerCase()}`,
    signatureKind: 'dwg-block',
    geometryHash: 'block:*geom:aaaaaaaaaaaaaaaa',
    legendKey: null,
    typeKey: 'power.socket.single',
    origin: 'user_changed',
    status: 'confirmed',
    reasons: [],
    ...overrides,
  };
}

describe('buildLibraryRecovery', () => {
  it('keeps one catalog type and warns when another block shares the hash', () => {
    const result = buildLibraryRecovery([
      row({ id: 'a', blockName: 'network', typeKey: 'comm.wifi_ap', geometryHash: 'block:*geom:sharedhash0001' }),
      row({ id: 'b', blockName: 'galay teura', typeKey: 'custom.lighting.motion', geometryHash: 'block:*geom:sharedhash0001', signature: 'block:galay teura' }),
      row({ id: 'c', blockName: '6e', typeKey: 'power.socket.single', geometryHash: 'block:*geom:onlysocket0001' }),
    ]);
    expect(result.ready.map((group) => group.blockName).sort()).toEqual(['6e', 'galay teura', 'network']);
    const network = result.ready.find((group) => group.blockName === 'network');
    expect(network?.sharedGeometryBlocks).toEqual(['galay teura']);
    expect(network?.legendLinked).toBe(false);
    expect(network?.hasGeometryHash).toBe(true);
    expect(result.conflicts).toEqual([]);
  });

  it('blocks a signature that mixes a catalog type with unclassified, and a signature with two types', () => {
    const result = buildLibraryRecovery([
      row({ id: 'wp1', blockName: 'WP', typeKey: 'other.grounding' }),
      row({ id: 'wp2', blockName: 'WP', typeKey: 'unknown.unclassified' }),
      row({ id: 'e1', blockName: '34e', typeKey: 'custom.power.tv', signature: 'block:34e' }),
      row({ id: 'e2', blockName: '34e', typeKey: 'unknown.unclassified', signature: 'block:34e' }),
      row({ id: 'u1', blockName: '*U195', typeKey: 'control.switch.single', signature: 'block:*u195', geometryHash: 'block:*geom:switchhash0001' }),
      row({ id: 'u2', blockName: '*U195', typeKey: 'control.switch.two_way', signature: 'block:*u195', geometryHash: 'block:*geom:switchhash0001' }),
      row({ id: 'ok', blockName: '23e', typeKey: 'custom.lighting.stair', signature: 'block:23e', geometryHash: 'block:*geom:stairhash00001' }),
    ]);
    expect(result.ready.map((group) => group.blockName)).toEqual(['23e']);
    expect(result.conflicts.map((group) => group.blockName).sort()).toEqual(['*U195', '34e', 'WP']);
    expect(result.conflicts.find((group) => group.blockName === 'WP')?.kinds).toContain('unclassified_sibling');
    expect(result.conflicts.find((group) => group.blockName === '*U195')?.kinds).toContain('type_disagreement');
  });

  it('flags GND-44 and drops rows without a hash, engine-only rows, and excluded rows', () => {
    const result = buildLibraryRecovery([
      row({ id: 'g', blockName: 'GND-44', typeKey: 'custom.lighting.stair', geometryHash: 'block:*geom:gnd44hash00001' }),
      row({ id: 'nohash', blockName: 'E1', geometryHash: '', signature: 'block:e1' }),
      row({ id: 'auto', blockName: 'AUTO', origin: 'auto', signature: 'block:auto' }),
      row({ id: 'out', blockName: 'OUT', reasons: ['user_excluded'], signature: 'block:out' }),
      row({ id: 'plain', blockName: 'contact', typeKey: 'unknown.unclassified', signature: 'block:contact' }),
    ]);
    expect(result.ready).toHaveLength(1);
    expect(result.ready[0]?.groundingNameWarning).toBe(true);
    expect(result.ready[0]?.approvalStatus).toBe('confirmed');
    expect(result.skippedNoHash).toBe(1);
    expect(result.skippedUnclassified).toBe(1);
    expect(result.conflicts).toEqual([]);
  });
});
