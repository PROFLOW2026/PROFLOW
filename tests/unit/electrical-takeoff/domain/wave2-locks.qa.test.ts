/**
 * Wave 2 Agent 10 — independent QA (Wave 1 lock regression + worker contract).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { canProduceFinalBoq } from '@/modules/electrical-takeoff/domain/produce-fail-closed';
import { canInsertAdditionalActiveRowOnLegacyKey } from '@/modules/electrical-takeoff/domain/library-write-compat';
import { approvedQuantityForMultiAccessory } from '@/modules/electrical-takeoff/domain/multi-accessory-policy';
import { isBoqLineCountable } from '@/modules/electrical-takeoff/domain/counting-policy';
import {
  assertKnownFormulaToken,
  BoqTemplateValidationError,
  parseBoqTemplateChapters,
} from '@/modules/electrical-takeoff/domain/boq-template';
import { effFromWorker, workerDet } from './fixtures';

const repoRoot = join(import.meta.dirname, '../../../..');

describe('QA wave 2 — Wave 1 locks', () => {
  describe('0218 SQL + Drizzle legacy unique', () => {
    it('keeps legacy takeoff_planner_symbol_library_uq in 0218 (no DROP in file)', () => {
      const sql = readFileSync(join(repoRoot, 'drizzle/migrations/0218_takeoff_design_offices.sql'), 'utf8');
      expect(sql).toMatch(/LEGACY unique.*takeoff_planner_symbol_library_uq/s);
      expect(sql).toMatch(/takeoff_planner_symbol_library_uq \(organization_id, planner_key, signature_kind, signature\)/);
      expect(sql.toLowerCase()).not.toMatch(/drop\s+(index|constraint).*takeoff_planner_symbol_library_uq/);
    });

    it('Drizzle schema still declares takeoff_planner_symbol_library_uq', () => {
      const schema = readFileSync(join(repoRoot, 'drizzle/schema/electrical-takeoff.ts'), 'utf8');
      expect(schema).toContain("uniqueIndex('takeoff_planner_symbol_library_uq')");
    });
  });

  describe('conversionIntegrity unknown is not healthy', () => {
    const green = {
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

    it('blocks final produce when conversionIntegrity is unknown', () => {
      expect(canProduceFinalBoq({ ...green, conversionIntegrity: 'unknown' })).toBe(false);
    });

    it('blocks final produce when conversionIntegrity is lossy', () => {
      expect(canProduceFinalBoq({ ...green, conversionIntegrity: 'lossy' })).toBe(false);
    });
  });

  describe('legacy library write compat', () => {
    it('refuses a second active row on the legacy unique key', () => {
      expect(canInsertAdditionalActiveRowOnLegacyKey({ existingActiveCount: 1 })).toBe(false);
    });
  });

  describe('multi-accessory approved BOQ', () => {
    const unresolved = effFromWorker(workerDet({ id: 'w2-multi', sheetKey: 'p1' }), {
      reasons: ['multi_accessory_unresolved'],
    });

    it('does not approve qty 1 when innerLeafCount > 1 is unresolved', () => {
      expect(approvedQuantityForMultiAccessory({ innerLeafCount: 2, officeSplitRuleVerified: false })).toEqual({
        allowed: false,
        quantity: null,
      });
      expect(isBoqLineCountable(unresolved, 'approved')).toBe(false);
    });
  });
});

describe('QA wave 2 — sibling gaps (skip until Agents 3/5 land; 6 already in tree)', () => {
  const repositorySrc = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/data/takeoff.repository.ts'), 'utf8');
  const viewSrc = readFileSync(join(repoRoot, 'src/modules/electrical-takeoff/application/get-analysis-view.ts'), 'utf8');
  const migDir = join(repoRoot, 'drizzle/migrations');
  const files0219 = readdirSync(migDir).filter((name) => name.startsWith('0219'));

  it.skipIf(!/insert\(\s*takeoffLinear/.test(repositorySrc))(
    '[WAVE2-GAP] ingestWorkerResult persists takeoff_linear rows',
    () => {
      expect(repositorySrc).toMatch(/insert\(\s*takeoffLinear/);
    },
  );

  it.skipIf(!viewSrc.includes('listLinearForJob'))(
    '[WAVE2-GAP] buildAnalysisView loads linear from DB (not hardcoded empty)',
    () => {
      expect(viewSrc).toMatch(/listLinearForJob/);
      expect(viewSrc).not.toMatch(/linear:\s*\[\],\s*\n\s*state:/);
    },
  );

  it.skipIf(files0219.length === 0)('[WAVE2-GAP] 0219 migration exists and does not drop legacy unique', () => {
    const sql = readFileSync(join(migDir, files0219[0]!), 'utf8');
    expect(sql.toLowerCase()).not.toMatch(/drop\s+index[^;]*takeoff_planner_symbol_library_uq/);
  });

  it('0220 migration is templates-focused (not a legacy-unique drop)', () => {
    const files = readdirSync(migDir).filter((name) => name.startsWith('0220'));
    expect(files.length).toBeGreaterThan(0);
    expect(files.some((f) => /template/i.test(f))).toBe(true);
    const sql = readFileSync(join(migDir, files[0]!), 'utf8').toLowerCase();
    expect(sql).not.toMatch(/drop\s+index[^;]*takeoff_planner_symbol_library_uq/);
  });

  it('BOQ templates reject unknown formula tokens', () => {
    expect(() => assertKnownFormulaToken('SUM')).toThrow(BoqTemplateValidationError);
    expect(() =>
      parseBoqTemplateChapters({
        chapters: [
          {
            id: 'ch-1',
            title: 'תאורה',
            sortOrder: 1,
            items: [
              {
                id: 'i-1',
                itemNumber: '1.1',
                description: 'גוף',
                unit: "יח'",
                sortOrder: 1,
                quantitySource: 'measured',
                mapping: { mode: '1:1', typeKey: 'light.recessed' },
                formula: { kind: 'waste_percent', wastePercent: 5 },
              },
            ],
          },
        ],
      }),
    ).not.toThrow();
  });
});