import { describe, expect, it } from 'vitest';
import { symbolLibraryEntrySchema } from '@/modules/electrical-takeoff/domain/contracts';
import { libraryTemplateForStorage, symbolLibraryForWorker } from '@/modules/electrical-takeoff/application/symbol-library-request';

describe('planner symbol library sent on the next analysis', () => {
  it('turns an upserted mask row into the worker template', () => {
    const [entry] = symbolLibraryForWorker([
      {
        id: 'lib-1',
        plannerKey: '7155',
        signatureKind: 'pdf-shape',
        signature: 'shape:abc',
        template: { maskB64: 'AQID', colorHex: '#112233' },
        typeKey: 'control.switch',
        label: 'סמל ללא סווג',
        verificationStatus: 'verified',
        createdAt: new Date('2026-11-15T08:00:00.000Z'),
      },
    ]);
    expect(symbolLibraryEntrySchema.parse(entry)).toMatchObject({
      signatureKind: 'pdf-shape',
      signature: 'shape:abc',
      typeKey: 'control.switch',
      template: { size: 64, maskB64: 'AQID', colorHex: '#112233' },
    });
  });

  it('drops a row the worker cannot match', () => {
    const entries = symbolLibraryForWorker([
      {
        id: 'bad',
        plannerKey: '7155',
        signatureKind: 'unknown',
        signature: 'shape:x',
        template: null,
        typeKey: 'control.switch',
        createdAt: new Date('2026-11-15T08:00:00.000Z'),
      },
    ]);
    expect(entries).toEqual([]);
  });

  it('omits library rows whose type is archived in the org catalog', () => {
    const entries = symbolLibraryForWorker(
      [
        {
          id: 'lib-old',
          plannerKey: '7155',
          signatureKind: 'dwg-block',
          signature: 'block:stair',
          template: { geometryHash: 'block:*geom:aaaaaaaa' },
          typeKey: 'custom.control.stair',
          createdAt: new Date('2026-11-16T08:00:00.000Z'),
        },
      ],
      new Set(['custom.control.stair']),
    );
    expect(entries).toEqual([]);
  });

  it('omits verified unclassified DWG rows and DWG rows without geometryHash', () => {
    const entries = symbolLibraryForWorker([
      {
        id: 'lib-unclassified',
        plannerKey: '7155',
        signatureKind: 'dwg-block',
        signature: 'block:t1',
        template: { geometryHash: 'block:*geom:aaaaaaaaaaaaaaaa' },
        typeKey: 'unknown.unclassified',
        verificationStatus: 'verified',
        createdAt: new Date('2026-11-16T08:00:00.000Z'),
      },
      {
        id: 'lib-no-hash',
        plannerKey: '7155',
        signatureKind: 'dwg-block',
        signature: 'block:t2',
        template: null,
        typeKey: 'light.point',
        verificationStatus: 'verified',
        createdAt: new Date('2026-11-16T08:00:00.000Z'),
      },
    ]);
    expect(entries).toEqual([]);
  });

  it('omits proposed and unverified rows from the worker payload', () => {
    const entries = symbolLibraryForWorker([
      {
        id: 'lib-proposed',
        plannerKey: '7155',
        signatureKind: 'dwg-block',
        signature: 'block:a',
        template: { geometryHash: 'block:*geom:aaaaaaaaaaaaaaaa' },
        typeKey: 'light.point',
        verificationStatus: 'proposed',
        createdAt: new Date('2026-11-16T08:00:00.000Z'),
      },
      {
        id: 'lib-verified',
        plannerKey: '7155',
        signatureKind: 'dwg-block',
        signature: 'block:b',
        template: { geometryHash: 'block:*geom:bbbbbbbbbbbbbbbb' },
        typeKey: 'light.point',
        verificationStatus: 'verified',
        createdAt: new Date('2026-11-16T08:00:00.000Z'),
      },
    ]);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.id).toBe('lib-verified');
  });

  it('sends a saved DWG fingerprint and does not treat it as a PDF mask', () => {
    const hash = 'block:*geom:b73128bb00000000';
    const entry = symbolLibraryForWorker([
      {
        id: 'lib-dwg',
        plannerKey: 'brandeis',
        signatureKind: 'dwg-block',
        signature: 'block:da3',
        template: { geometryHash: hash },
        typeKey: 'light.point',
        verificationStatus: 'verified',
        createdAt: new Date('2026-11-16T08:00:00.000Z'),
      },
    ])[0];
    expect(entry).toBeDefined();
    if (!entry) return;
    expect(entry.geometryHash).toBe(hash);
    expect(entry.template).toBeUndefined();
    expect(libraryTemplateForStorage(entry)).toEqual({ geometryHash: hash });
  });
});
