import { describe, expect, it } from 'vitest';
import { coerceWorkerWireJson } from '@/modules/electrical-takeoff/domain/worker-json';

describe('worker wire unicode', () => {
  it('replaces lone surrogates and NULs before ingest', () => {
    const cleaned = coerceWorkerWireJson({
      note: `ok${String.fromCharCode(0xdc8c)}`,
      empty: `a${String.fromCharCode(0)}b`,
      emoji: 'שלום 😀',
      typeKey: null,
    }) as { note: string; empty: string; emoji: string; typeKey: null };

    expect(cleaned.note).toBe('ok\uFFFD');
    expect(cleaned.empty).toBe('a\uFFFDb');
    expect(cleaned.emoji).toBe('שלום 😀');
    expect(cleaned.typeKey).toBeNull();
  });
});
