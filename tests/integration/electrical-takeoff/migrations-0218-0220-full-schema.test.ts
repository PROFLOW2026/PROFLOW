import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTakeoffTestDatabase } from '../../setup/takeoff-integration-pglite';
import { createProjectAs } from '../../setup/dg-fixtures';
import { createTestOrganization, createTestUser, seedSystem } from '../../setup/fixtures';
import { resultRows, type TestDatabase } from '../../setup/database';
import { insertAnalysis, upsertLibraryEntry } from '@/modules/electrical-takeoff/data/takeoff.repository';
import { takeoffDesignOffices, takeoffPlannerSymbolLibrary } from '@drizzle/schema';
import { eq, and } from 'drizzle-orm';

function errorText(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current) && parts.length < 8) {
    seen.add(current);
    const record = current as { message?: unknown; detail?: unknown; cause?: unknown };
    if (typeof record.message === 'string') parts.push(record.message);
    if (typeof record.detail === 'string') parts.push(record.detail);
    current = record.cause;
  }
  return parts.join('\n');
}

const journal = JSON.parse(
  readFileSync(path.resolve(process.cwd(), 'drizzle/migrations/meta/_journal.json'), 'utf8'),
) as { entries: { idx: number; tag: string }[] };

describe('0218–0220 on the real journal schema (isolated PGlite)', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTakeoffTestDatabase();
    await seedSystem(database);
  }, 180_000);

  afterAll(async () => {
    await database.close();
  });

  it('journals 0218–0220 and keeps 0221 plus reverse outside the journal', () => {
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags).toContain('0218_takeoff_design_offices');
    expect(tags).toContain('0219_takeoff_library_relations');
    expect(tags).toContain('0220_takeoff_boq_templates');
    expect(tags).not.toContain('0219_takeoff_library_unique_cutover');
    expect(tags).not.toContain('0221_takeoff_library_unique_cutover');
    expect(journal.entries.find((entry) => entry.tag === '0218_takeoff_design_offices')?.idx).toBe(214);
    expect(journal.entries.find((entry) => entry.tag === '0219_takeoff_library_relations')?.idx).toBe(215);
    expect(journal.entries.find((entry) => entry.tag === '0220_takeoff_boq_templates')?.idx).toBe(216);
  });

  it('keeps the legacy unique, attaches the approvals guard, and enforces office-required relations', async () => {
    const owner = await createTestUser(database, 'takeoff-schema-owner@example.test');
    const { organization } = await createTestOrganization(database, owner, 'Takeoff Schema Org');
    const projectId = await createProjectAs(database, owner.id, organization.id, 'Schema');

    await database.asService(async (db) => {
      const indexes = resultRows<{ indexname: string }>(
        await db.execute(sql`
          SELECT indexname FROM pg_indexes
          WHERE indexname IN (
            'takeoff_planner_symbol_library_uq',
            'takeoff_planner_symbol_library_active_identity_uq',
            'takeoff_boq_templates_version_uq'
          )
        `),
      ).map((row) => row.indexname);
      expect(indexes).toEqual(
        expect.arrayContaining([
          'takeoff_planner_symbol_library_uq',
          'takeoff_planner_symbol_library_active_identity_uq',
          'takeoff_boq_templates_version_uq',
        ]),
      );

      const guard = resultRows<{ proname: string }>(
        await db.execute(sql`
          SELECT p.proname
          FROM pg_trigger t
          JOIN pg_proc p ON p.oid = t.tgfoid
          WHERE t.tgrelid = 'public.takeoff_approvals'::regclass
            AND NOT t.tgisinternal
            AND p.proname IN ('takeoff_approvals_guard', 'takeoff_approvals_insert_guard')
        `),
      ).map((row) => row.proname);
      expect(guard).toEqual(expect.arrayContaining(['takeoff_approvals_guard', 'takeoff_approvals_insert_guard']));

      const analysis = await insertAnalysis(db, {
        organizationId: organization.id,
        projectId,
        name: 'ניתוח סכמה',
        plannerKey: 'acme',
        createdByActorType: 'internal',
      });

      const [office] = await db
        .insert(takeoffDesignOffices)
        .values({
          organizationId: organization.id,
          name: 'acme',
          slug: 'acme',
          isDefault: true,
        })
        .returning();
      expect(office?.id).toBeTruthy();

      const library = await upsertLibraryEntry(db, {
        organizationId: organization.id,
        plannerKey: 'acme',
        officeId: office!.id,
        signatureKind: 'dwg-block',
        signature: 'block:SOCKET',
        typeKey: 'power.socket.single',
        geometryHash: 'block:*geom:aaaaaaaa',
        attrPresence: 'not_applicable',
        dynamicPresence: 'not_applicable',
        learnedFromKind: 'manual',
      });

      await db.execute(sql`
        UPDATE public.takeoff_planner_symbol_library
        SET verification_status = 'verified',
            verified_by_user_id = ${owner.id},
            verified_at = now(),
            learned_from_kind = 'manual',
            office_id = ${office!.id}
        WHERE id = ${library.id}
      `);

      const verified = await db
        .select({
          status: takeoffPlannerSymbolLibrary.verificationStatus,
        })
        .from(takeoffPlannerSymbolLibrary)
        .where(
          and(
            eq(takeoffPlannerSymbolLibrary.organizationId, organization.id),
            eq(takeoffPlannerSymbolLibrary.id, library.id),
          ),
        );
      expect(verified[0]?.status).toBe('verified');

      await expect(
        db.execute(sql`
          INSERT INTO public.takeoff_planner_symbol_library_aliases
            (organization_id, library_entry_id, alias_kind, alias_value)
          VALUES (${organization.id}::uuid, ${library.id}::uuid, 'block_name', 'NULL-OFFICE')
        `),
      ).rejects.toThrow();

      await db.execute(sql`
        INSERT INTO public.takeoff_planner_symbol_library_history
          (organization_id, office_id, library_entry_id, action)
        VALUES (${organization.id}::uuid, ${office!.id}::uuid, ${library.id}::uuid, 'verified')
      `);

      await expect(
        db.execute(sql`
          UPDATE public.takeoff_planner_symbol_library_history SET action = 'updated'
        `),
      ).rejects.toThrow();

      await db.execute(sql`
        INSERT INTO public.takeoff_approvals (
          organization_id, project_id, analysis_id, boq_json, detections_hash,
          file_versions_json, rule_set_version, restore_complete
        ) VALUES (
          ${organization.id}::uuid, ${projectId}::uuid, ${analysis.id}::uuid,
          '{"legacy":true}'::jsonb, 'legacy-hash', '{}'::jsonb, 1, false
        )
      `);

      await expect(
        db.execute(sql`
          INSERT INTO public.takeoff_approvals (
            organization_id, project_id, analysis_id, boq_json, detections_hash,
            file_versions_json, rule_set_version, restore_complete
          ) VALUES (
            ${organization.id}::uuid, ${projectId}::uuid, ${analysis.id}::uuid,
            '{}'::jsonb, 'new-hash', '{}'::jsonb, 1, true
          )
        `),
      ).rejects.toThrow();

      await db.execute(sql`
        INSERT INTO public.takeoff_approvals (
          organization_id, project_id, analysis_id, boq_json, detections_hash,
          file_versions_json, rule_set_version, restore_complete,
          library_snapshot, catalog_snapshot, detections_snapshot, approval_edits_json,
          linear_snapshot, rule_set_snapshot, engine_versions, template_snapshot
        ) VALUES (
          ${organization.id}::uuid, ${projectId}::uuid, ${analysis.id}::uuid,
          '{"lines":[]}'::jsonb, 'ok-hash', '{}'::jsonb, 1, true,
          '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
          '[]'::jsonb, '{"id":"default-count-each-v1","version":1}'::jsonb, '{}'::jsonb, '{}'::jsonb
        )
      `);
    });
  });

  it('strips template and override identity, and checks restore line content on the journal schema', async () => {
    const owner = await createTestUser(database, 'takeoff-schema-verifier@example.test');
    const verifier = await createTestUser(database, 'takeoff-schema-verifier-2@example.test');
    const { organization } = await createTestOrganization(database, owner, 'Takeoff Schema Identity');
    const projectId = await createProjectAs(database, owner.id, organization.id, 'Identity');

    await database.asService(async (db) => {
      const analysis = await insertAnalysis(db, {
        organizationId: organization.id,
        projectId,
        name: 'ניתוח זהות',
        plannerKey: 'acme',
        createdByActorType: 'internal',
      });
      const [office] = await db
        .insert(takeoffDesignOffices)
        .values({
          organizationId: organization.id,
          name: 'acme',
          slug: 'acme',
          isDefault: true,
        })
        .returning();

      const library = await upsertLibraryEntry(db, {
        organizationId: organization.id,
        plannerKey: 'acme',
        officeId: office!.id,
        signatureKind: 'dwg-block',
        signature: 'block:SOCKET',
        typeKey: 'power.socket.single',
        geometryHash: 'block:*geom:aaaaaaaa',
        template: { geometryHash: 'block:*geom:aaaaaaaa' },
        attrPresence: 'not_applicable',
        dynamicPresence: 'not_applicable',
        learnedFromKind: 'manual',
      });

      await db.execute(sql`
        UPDATE public.takeoff_planner_symbol_library
        SET verification_status = 'verified',
            verified_by_user_id = ${verifier.id}::uuid,
            verified_at = now(),
            learned_from_kind = 'manual',
            office_id = ${office!.id}::uuid
        WHERE id = ${library.id}::uuid
      `);
      await db.execute(sql`
        UPDATE public.takeoff_planner_symbol_library
        SET template = jsonb_set(template, '{geometryHash}', '"block:*geom:bbbbbbbb"'::jsonb)
        WHERE id = ${library.id}::uuid
      `);
      const stripped = resultRows<{ verification_status: string; geometry_hash: string }>(
        await db.execute(sql`
          SELECT verification_status, geometry_hash
          FROM public.takeoff_planner_symbol_library WHERE id = ${library.id}::uuid
        `),
      );
      expect(stripped[0]?.verification_status).toBe('unverified');
      expect(stripped[0]?.geometry_hash).toBe('block:*geom:aaaaaaaa');

      await db.execute(sql`
        UPDATE public.takeoff_planner_symbol_library
        SET template = '{"geometryHash":"block:*geom:aaaaaaaa"}'::jsonb,
            verification_status = 'verified',
            verified_by_user_id = ${verifier.id}::uuid,
            verified_at = now()
        WHERE id = ${library.id}::uuid
      `);

      await db.execute(sql`
        INSERT INTO public.takeoff_project_overrides
          (organization_id, project_id, office_id, library_entry_id, type_key,
           verification_status, verified_by_user_id, verified_at)
        VALUES (
          ${organization.id}::uuid, ${projectId}::uuid, ${office!.id}::uuid, ${library.id}::uuid,
          'power.socket.single', 'verified', ${verifier.id}::uuid, now()
        )
      `);
      await db.execute(sql`
        UPDATE public.takeoff_project_overrides
        SET type_key = 'power.socket.duplex'
        WHERE library_entry_id = ${library.id}::uuid
      `);
      const override = resultRows<{ verification_status: string; verified_by_user_id: string | null }>(
        await db.execute(sql`
          SELECT verification_status, verified_by_user_id
          FROM public.takeoff_project_overrides WHERE library_entry_id = ${library.id}::uuid
        `),
      );
      expect(override[0]?.verification_status).toBe('unverified');
      expect(override[0]?.verified_by_user_id).toBeNull();

      await db.execute(sql`
        UPDATE public.takeoff_project_overrides
        SET verification_status = 'verified',
            verified_by_user_id = ${verifier.id}::uuid,
            verified_at = now()
        WHERE library_entry_id = ${library.id}::uuid
      `);
      await db.execute(sql`
        UPDATE public.takeoff_project_overrides
        SET exclude = true
        WHERE library_entry_id = ${library.id}::uuid
      `);
      const excluded = resultRows<{ verification_status: string; exclude: boolean }>(
        await db.execute(sql`
          SELECT verification_status, exclude
          FROM public.takeoff_project_overrides WHERE library_entry_id = ${library.id}::uuid
        `),
      );
      expect(excluded[0]?.exclude).toBe(true);
      expect(excluded[0]?.verification_status).toBe('unverified');

      let contradiction: unknown;
      try {
        await db.execute(sql`
          INSERT INTO public.takeoff_project_overrides
            (organization_id, project_id, office_id, library_entry_id, signature)
          VALUES (
            ${organization.id}::uuid, ${projectId}::uuid, ${office!.id}::uuid, ${library.id}::uuid,
            'block:NOT-SOCKET'
          )
        `);
      } catch (error) {
        contradiction = error;
      }
      expect(errorText(contradiction)).toMatch(/contradicts the linked library/i);

      const deviceLine = `{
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
      let missingDetection: unknown;
      try {
        await db.execute(sql`
          INSERT INTO public.takeoff_approvals (
            organization_id, project_id, analysis_id, boq_json, detections_hash,
            file_versions_json, rule_set_version, restore_complete,
            library_snapshot, catalog_snapshot, detections_snapshot, approval_edits_json,
            linear_snapshot, rule_set_snapshot, engine_versions, template_snapshot
          ) VALUES (
            ${organization.id}::uuid, ${projectId}::uuid, ${analysis.id}::uuid,
            ${`{"lines":[${deviceLine}]}`}::jsonb, 'missing-det', '{}'::jsonb, 1, true,
            '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
            '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb
          )
        `);
      } catch (error) {
        missingDetection = error;
      }
      expect(errorText(missingDetection)).toMatch(/detections_snapshot/i);

      const lengthLine = `{
        "key":"length|null|||linear",
        "typeKey":null,
        "label":"conduit",
        "category":"conduit_tray",
        "lineKind":"length",
        "unit":"m",
        "quantity":3.5,
        "floor":null,
        "areaId":null,
        "ruleId":"linear",
        "detectionIds":["run-1"],
        "breakdown":{"high":1,"medium":0,"low":0,"unclassified":0,"userAdded":0,"userConfirmed":0},
        "verified":true
      }`;
      await db.execute(sql`
        INSERT INTO public.takeoff_approvals (
          organization_id, project_id, analysis_id, boq_json, detections_hash,
          file_versions_json, rule_set_version, restore_complete,
          library_snapshot, catalog_snapshot, detections_snapshot, approval_edits_json,
          linear_snapshot, rule_set_snapshot, engine_versions, template_snapshot
        ) VALUES (
          ${organization.id}::uuid, ${projectId}::uuid, ${analysis.id}::uuid,
          ${`{"lines":[${lengthLine}]}`}::jsonb, 'length-only', '{}'::jsonb, 1, true,
          '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
          '[{"id":"run-1"}]'::jsonb, '{"id":"default-count-each-v1","version":1}'::jsonb, '{}'::jsonb, '{}'::jsonb
        )
      `);

      let emptyRule: unknown;
      try {
        await db.execute(sql`
          INSERT INTO public.takeoff_approvals (
            organization_id, project_id, analysis_id, boq_json, detections_hash,
            file_versions_json, rule_set_version, restore_complete,
            library_snapshot, catalog_snapshot, detections_snapshot, approval_edits_json,
            linear_snapshot, rule_set_snapshot, engine_versions, template_snapshot
          ) VALUES (
            ${organization.id}::uuid, ${projectId}::uuid, ${analysis.id}::uuid,
            '{"lines":[]}'::jsonb, 'empty-rule', '{}'::jsonb, 1, true,
            '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
            '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb
          )
        `);
      } catch (error) {
        emptyRule = error;
      }
      expect(errorText(emptyRule)).toMatch(/rule_set_snapshot|rule-set/i);

      await db.execute(sql`
        INSERT INTO public.takeoff_approvals (
          organization_id, project_id, analysis_id, boq_json, detections_hash,
          file_versions_json, rule_set_version, restore_complete,
          library_snapshot, catalog_snapshot, detections_snapshot, approval_edits_json,
          linear_snapshot, rule_set_snapshot, engine_versions, template_snapshot
        ) VALUES (
          ${organization.id}::uuid, ${projectId}::uuid, ${analysis.id}::uuid,
          ${`{"lines":[${deviceLine}]}`}::jsonb, 'geom-only', '{}'::jsonb, 1, true,
          '[]'::jsonb, '[{"key":"power.socket.single"}]'::jsonb,
          '[{"id":"d1","geometryHash":"block:*geom:aaaaaaaa"}]'::jsonb, '[]'::jsonb,
          '[]'::jsonb, '{"id":"default-count-each-v1","version":1}'::jsonb, '{}'::jsonb, '{}'::jsonb
        )
      `);

      let missingLibrary: unknown;
      try {
        await db.execute(sql`
          INSERT INTO public.takeoff_approvals (
            organization_id, project_id, analysis_id, boq_json, detections_hash,
            file_versions_json, rule_set_version, restore_complete,
            library_snapshot, catalog_snapshot, detections_snapshot, approval_edits_json,
            linear_snapshot, rule_set_snapshot, engine_versions, template_snapshot
          ) VALUES (
            ${organization.id}::uuid, ${projectId}::uuid, ${analysis.id}::uuid,
            ${`{"lines":[${deviceLine}]}`}::jsonb, 'lib-hash', '{}'::jsonb, 1, true,
            '[]'::jsonb, '[{"key":"power.socket.single"}]'::jsonb,
            '[{"id":"d1","classifiedBy":"library","geometryHash":"block:*geom:aaaaaaaa"}]'::jsonb, '[]'::jsonb,
            '[]'::jsonb, '{"id":"default-count-each-v1","version":1}'::jsonb, '{}'::jsonb, '{}'::jsonb
          )
        `);
      } catch (error) {
        missingLibrary = error;
      }
      expect(errorText(missingLibrary)).toMatch(/library_snapshot/i);

      await db.execute(sql`DELETE FROM public.profiles WHERE id = ${verifier.id}::uuid`);
      const stillVerified = resultRows<{ verification_status: string; verified_by_user_id: string | null }>(
        await db.execute(sql`
          SELECT verification_status, verified_by_user_id
          FROM public.takeoff_planner_symbol_library WHERE id = ${library.id}::uuid
        `),
      );
      expect(stillVerified[0]?.verification_status).toBe('verified');
      expect(stillVerified[0]?.verified_by_user_id).toBeNull();
    });
  });
});
