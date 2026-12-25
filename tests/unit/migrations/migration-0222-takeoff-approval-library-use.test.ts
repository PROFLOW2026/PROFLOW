import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { withRawPglite } from '@tests/setup/database';

const sql0222 = readFileSync(
  path.join(process.cwd(), 'drizzle/migrations/0222_takeoff_approval_library_use.sql'),
  'utf8',
);
const journal = readFileSync(path.join(process.cwd(), 'drizzle/migrations/meta/_journal.json'), 'utf8');

const DEVICE_LINE = `{
  "key":"device_count|power.socket.single|||legend-count",
  "typeKey":"power.socket.single",
  "label":"socket",
  "category":"power",
  "lineKind":"device_count",
  "unit":"ea",
  "quantity":1,
  "floor":null,
  "areaId":null,
  "ruleId":"legend-count",
  "detectionIds":["d1"],
  "breakdown":{"high":1,"medium":0,"low":0,"unclassified":0,"userAdded":0,"userConfirmed":0},
  "verified":false
}`;

const RULE_SET = `{"id":"rs-1","version":1}`;

describe('0222 takeoff approval library use', { timeout: 30_000 }, () => {
  it('is journaled after 0220 and does not journal 0221', () => {
    expect(journal).toContain('"tag": "0222_takeoff_approval_library_use"');
    expect(journal).not.toContain('"tag": "0221_takeoff_library_unique_cutover"');
    expect(sql0222).toContain('CREATE OR REPLACE FUNCTION app.takeoff_approvals_insert_guard()');
    expect(sql0222).toContain("det->>'classifiedBy' = 'library'");
    expect(sql0222).toContain("det->>'identitySource' = 'library'");
    expect(sql0222).not.toMatch(/classifiedBy' = 'library'\s+OR NULLIF\(btrim\(det->>'geometryHash'\)/);
    expect(sql0222).toContain("NULLIF(btrim(det->>'libraryEntryId'), '') IS NULL");
    expect(sql0222).toContain("jsonb_typeof(lib->'version') = 'number'");
  });

  it('allows geometryHash-only detections without a library snapshot, and still restores library use', async () => {
    await withRawPglite(async (client) => {
      await client.exec(`CREATE SCHEMA IF NOT EXISTS app;`);
      await client.exec(`
        CREATE TABLE public.takeoff_approvals (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          restore_complete boolean NOT NULL DEFAULT false,
          boq_json jsonb NOT NULL DEFAULT '{}'::jsonb,
          library_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
          catalog_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
          detections_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
          approval_edits_json jsonb NOT NULL DEFAULT '[]'::jsonb,
          linear_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
          rule_set_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
          engine_versions jsonb NOT NULL DEFAULT '{}'::jsonb,
          template_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
          file_versions_json jsonb NOT NULL DEFAULT '{}'::jsonb,
          rule_set_version integer NOT NULL DEFAULT 1,
          library_version_fingerprint text
        );
      `);
      await client.exec(sql0222);
      await client.exec(`
        CREATE TRIGGER takeoff_approvals_insert_guard
        BEFORE INSERT ON public.takeoff_approvals
        FOR EACH ROW EXECUTE FUNCTION app.takeoff_approvals_insert_guard();
      `);

      const insert = async (
        detections: string,
        library: string,
        fingerprint: string | null = null,
      ) => {
        const fp = fingerprint ? `'${fingerprint}'` : 'NULL';
        await client.exec(`
          INSERT INTO public.takeoff_approvals (
            restore_complete, boq_json, detections_snapshot, catalog_snapshot, library_snapshot,
            approval_edits_json, linear_snapshot, rule_set_snapshot, engine_versions,
            template_snapshot, file_versions_json, rule_set_version, library_version_fingerprint
          ) VALUES (
            true,
            '{"lines":[${DEVICE_LINE}]}'::jsonb,
            '${detections}'::jsonb,
            '[{"key":"power.socket.single"}]'::jsonb,
            '${library}'::jsonb,
            '[]'::jsonb, '[]'::jsonb, '${RULE_SET}'::jsonb, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, 1, ${fp}
          );
        `);
      };

      await insert('[{"id":"d1","geometryHash":"block:*geom:aaaaaaaa"}]', '[]');

      await expect(
        insert('[{"id":"d1","classifiedBy":"library","geometryHash":"block:*geom:aaaaaaaa"}]', '[]'),
      ).rejects.toThrow(/library_snapshot/i);

      await expect(
        insert(
          '[{"id":"d1","classifiedBy":"library","geometryHash":"block:*geom:aaaaaaaa","libraryEntryId":"lib-1"}]',
          '[{"id":"lib-1","geometryHash":"block:*geom:aaaaaaaa","version":1}]',
        ),
      ).rejects.toThrow(/library_version_fingerprint/i);

      await expect(
        insert(
          '[{"id":"d1","classifiedBy":"library","geometryHash":"block:*geom:aaaaaaaa","libraryEntryId":"lib-1"}]',
          '[{"id":"lib-2","geometryHash":"block:*geom:aaaaaaaa","signature":"block-a","version":1}]',
          'fp-used',
        ),
      ).rejects.toThrow(/library_snapshot/i);

      await expect(
        insert(
          '[{"id":"d1","classifiedBy":"library","geometryHash":"block:*geom:aaaaaaaa","libraryEntryId":"lib-1"}]',
          '[{"id":"lib-1","geometryHash":"block:*geom:aaaaaaaa"}]',
          'fp-used',
        ),
      ).rejects.toThrow(/library_snapshot/i);

      await insert(
        '[{"id":"d1","classifiedBy":"library","geometryHash":"block:*geom:otherhash","libraryEntryId":"lib-1"}]',
        '[{"id":"lib-1","geometryHash":"block:*geom:aaaaaaaa","version":4}]',
        'fp-used',
      );
    });
  });
});
