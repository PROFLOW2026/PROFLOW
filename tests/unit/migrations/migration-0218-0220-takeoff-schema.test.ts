import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { withRawPglite } from '@tests/setup/database';

const migDir = path.join(process.cwd(), 'drizzle/migrations');
const sql0218 = readFileSync(path.join(migDir, '0218_takeoff_design_offices.sql'), 'utf8');
const sql0219 = readFileSync(path.join(migDir, '0219_takeoff_library_relations.sql'), 'utf8');
const sql0220 = readFileSync(path.join(migDir, '0220_takeoff_boq_templates.sql'), 'utf8');
const sql0221 = readFileSync(path.join(migDir, '0221_takeoff_library_unique_cutover.sql'), 'utf8');
const sql0221Reverse = readFileSync(path.join(migDir, '0221_takeoff_library_unique_cutover.reverse.sql'), 'utf8');
const journal = readFileSync(path.join(migDir, 'meta/_journal.json'), 'utf8');

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT_A = '33333333-3333-4333-8333-333333333333';
const PROJECT_B = '44444444-4444-4444-8444-444444444444';
const PROJECT_C = '45454545-4545-4454-8454-454545454545';
const ANALYSIS_A = '55555555-5555-4555-8555-555555555555';
const JOB_A = '66666666-6666-4666-8666-666666666666';
const LIB_A = '77777777-7777-4777-8777-777777777777';
const LIB_UNKNOWN = '88888888-8888-4888-8888-888888888888';
const LIB_B = '99999999-9999-4999-8999-999999999999';
const LIB_ACME2 = 'abababab-abab-4aba-8aba-abababababab';
const APPROVAL_A = '12121212-1212-4121-8121-121212121212';
const LIB_FRESH = 'cdcdcdcd-cdcd-4cdc-8cdc-cdcdcdcdcdcd';
const ANALYSIS_B = '56565656-5656-4565-8565-565656565656';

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

const LENGTH_LINE = `{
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

function boqWithLines(linesSql: string): string {
  return `{"lines":[${linesSql}]}`;
}

const STUB_SCHEMA = `
  CREATE SCHEMA IF NOT EXISTS app;
  DO $role$
  BEGIN
    CREATE ROLE authenticated;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END
  $role$;
  DO $role_svc$
  BEGIN
    CREATE ROLE service_role;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END
  $role_svc$;

  CREATE TABLE public.organizations (id uuid PRIMARY KEY);
  CREATE TABLE public.profiles (id uuid PRIMARY KEY);
  CREATE TABLE public.projects (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE
  );
  CREATE UNIQUE INDEX projects_id_organization_id_uq ON public.projects (id, organization_id);

  CREATE TABLE public.storage_files (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE
  );
  CREATE UNIQUE INDEX storage_files_id_org_uq ON public.storage_files (id, organization_id);

  CREATE TABLE public.takeoff_analyses (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
    project_id uuid NOT NULL,
    name text NOT NULL DEFAULT 'a',
    planner_key text NOT NULL DEFAULT 'unknown',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE public.takeoff_jobs (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
    project_id uuid NOT NULL,
    analysis_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE public.takeoff_planner_symbol_library (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
    planner_key text NOT NULL,
    signature_kind text NOT NULL,
    signature text NOT NULL,
    template jsonb,
    type_key text NOT NULL,
    label text,
    created_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX takeoff_planner_symbol_library_uq
    ON public.takeoff_planner_symbol_library (organization_id, planner_key, signature_kind, signature);

  CREATE TABLE public.takeoff_approvals (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    project_id uuid NOT NULL,
    analysis_id uuid NOT NULL,
    boq_json jsonb NOT NULL,
    detections_hash text NOT NULL,
    file_versions_json jsonb NOT NULL,
    rule_set_version integer NOT NULL,
    approved_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
    approved_at timestamptz NOT NULL DEFAULT now(),
    reopened_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  CREATE OR REPLACE FUNCTION app.takeoff_approvals_guard()
  RETURNS trigger LANGUAGE plpgsql AS $fn$
  BEGIN
    RETURN COALESCE(NEW, OLD);
  END
  $fn$;
  CREATE TRIGGER takeoff_approvals_guard
    BEFORE UPDATE OR DELETE ON public.takeoff_approvals
    FOR EACH ROW EXECUTE FUNCTION app.takeoff_approvals_guard();

  CREATE OR REPLACE FUNCTION app.is_org_member(p_organization_id uuid) RETURNS boolean
    LANGUAGE sql STABLE AS $fn$
      SELECT coalesce(current_setting('test.org_id', true), '') = p_organization_id::text
    $fn$;
  CREATE OR REPLACE FUNCTION app.has_org_permission(p_organization_id uuid, p_permission text) RETURNS boolean
    LANGUAGE sql STABLE AS $fn$
      SELECT coalesce(current_setting('test.org_id', true), '') = p_organization_id::text
         AND (',' || coalesce(current_setting('test.perms', true), '') || ',')
           LIKE ('%,' || p_permission || ',%')
    $fn$;
  CREATE OR REPLACE FUNCTION app.has_project_capability(p_organization_id uuid, p_project_id uuid, p_capability text)
  RETURNS boolean LANGUAGE sql STABLE AS $fn$
    SELECT app.is_org_member(p_organization_id)
       AND (
         coalesce(current_setting('test.project_ids', true), '') = ''
         OR (',' || coalesce(current_setting('test.project_ids', true), '') || ',')
            LIKE ('%,' || p_project_id::text || ',%')
       )
  $fn$;

  GRANT USAGE ON SCHEMA public TO authenticated;
  GRANT USAGE ON SCHEMA app TO authenticated;
  GRANT EXECUTE ON FUNCTION app.is_org_member(uuid) TO authenticated;
  GRANT EXECUTE ON FUNCTION app.has_org_permission(uuid, text) TO authenticated;
  GRANT EXECUTE ON FUNCTION app.has_project_capability(uuid, uuid, text) TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
`;

async function asAuthenticated(
  client: { exec: (query: string) => Promise<unknown> },
  orgId: string,
  perms: readonly string[],
  run: () => Promise<void>,
  projectIds: readonly string[] = [],
): Promise<void> {
  await client.exec('SET ROLE authenticated');
  await client.exec(`SELECT set_config('test.org_id', '${orgId}', false)`);
  await client.exec(`SELECT set_config('test.perms', '${perms.join(',')}', false)`);
  await client.exec(`SELECT set_config('test.project_ids', '${projectIds.join(',')}', false)`);
  try {
    await run();
  } finally {
    await client.exec('RESET ROLE');
    await client.exec(`SELECT set_config('test.org_id', '', false)`);
    await client.exec(`SELECT set_config('test.perms', '', false)`);
    await client.exec(`SELECT set_config('test.project_ids', '', false)`);
  }
}

async function seedBase(client: { exec: (query: string) => Promise<unknown> }): Promise<void> {
  await client.exec(STUB_SCHEMA);
  await client.exec(`
    INSERT INTO public.organizations (id) VALUES ('${ORG_A}'), ('${ORG_B}');
    INSERT INTO public.profiles (id) VALUES ('${USER_A}');
    INSERT INTO public.projects (id, organization_id) VALUES
      ('${PROJECT_A}', '${ORG_A}'),
      ('${PROJECT_C}', '${ORG_A}'),
      ('${PROJECT_B}', '${ORG_B}');
    INSERT INTO public.takeoff_analyses (id, organization_id, project_id, planner_key, name) VALUES
      ('${ANALYSIS_A}', '${ORG_A}', '${PROJECT_A}', 'acme', 'A1');
    INSERT INTO public.takeoff_jobs (id, organization_id, project_id, analysis_id) VALUES
      ('${JOB_A}', '${ORG_A}', '${PROJECT_A}', '${ANALYSIS_A}');
    INSERT INTO public.takeoff_planner_symbol_library
      (id, organization_id, planner_key, signature_kind, signature, type_key, template)
    VALUES
      ('${LIB_A}', '${ORG_A}', 'acme', 'dwg-block', 'block:SOCKET', 'power.socket.single',
        '{"geometryHash":"block:*geom:aaaaaaaa"}'::jsonb),
      ('${LIB_UNKNOWN}', '${ORG_A}', 'unknown', 'dwg-block', 'block:OLD', 'power.socket.single', NULL),
      ('${LIB_ACME2}', '${ORG_A}', 'beta', 'dwg-block', 'block:LIGHT', 'light.recessed', NULL),
      ('${LIB_B}', '${ORG_B}', 'acme', 'dwg-block', 'block:SOCKET', 'power.socket.single',
        '{"geometryHash":"block:*geom:bbbbbbbb"}'::jsonb);
  `);
}

async function applyChain(client: { exec: (query: string) => Promise<unknown> }): Promise<void> {
  await client.exec(sql0218);
  await client.exec(sql0219);
  await client.exec(sql0220);
}

describe('migrations 0218-0220 takeoff schema (isolated PGlite)', { timeout: 30_000 }, () => {
  it('keeps the legacy unique in 0218-0220 and journals them; 0221 is the gated cutover only', () => {
    for (const sql of [sql0218, sql0219, sql0220]) {
      expect(sql).toMatch(/PREPARED ONLY/i);
      expect(sql.toLowerCase()).not.toMatch(/drop\s+(index|constraint)\b[^;]*takeoff_planner_symbol_library_uq/);
    }
    expect(sql0218).toMatch(/LEGACY unique/i);
    expect(journal).toContain('0218_takeoff_design_offices');
    expect(journal).toContain('0219_takeoff_library_relations');
    expect(journal).toContain('0220_takeoff_boq_templates');
    expect(journal).not.toContain('0221_takeoff_library_unique_cutover');
    expect(sql0221).toMatch(/DROP INDEX IF EXISTS public.takeoff_planner_symbol_library_uq/);
    expect(sql0221).toMatch(/0221 cutover blocked/);
    expect(sql0221Reverse).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS takeoff_planner_symbol_library_uq/);
    expect(sql0221Reverse).toMatch(/0221 reverse blocked/);
  });

  it('applies 0218→0219→0220, backfills offices without picking a default among many, and is idempotent', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);

      const offices = (
        await client.query<{ slug: string; is_default: boolean; organization_id: string }>(
          `SELECT slug, is_default, organization_id FROM public.takeoff_design_offices ORDER BY organization_id, slug`,
        )
      ).rows;
      const orgA = offices.filter((row) => row.organization_id === ORG_A);
      expect(orgA.map((row) => row.slug).sort()).toEqual(['acme', 'beta', 'unknown']);
      expect(orgA.every((row) => row.is_default === false)).toBe(true);
      const orgB = offices.filter((row) => row.organization_id === ORG_B);
      expect(orgB).toHaveLength(1);
      expect(orgB[0]?.slug).toBe('acme');
      expect(orgB[0]?.is_default).toBe(true);

      const mapped = (
        await client.query<{ office_id: string | null }>(
          `SELECT office_id FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(mapped?.office_id).toBeTruthy();

      const hashes = (
        await client.query<{ geometry_hash: string; verification_status: string }>(
          `SELECT geometry_hash, verification_status FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(hashes?.geometry_hash).toBe('block:*geom:aaaaaaaa');
      expect(hashes?.verification_status).toBe('unverified');

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library SET verification_status = 'proposed' WHERE id = '${LIB_A}'`,
      );
      await applyChain(client);
      const again = (
        await client.query<{ verification_status: string }>(
          `SELECT verification_status FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(again?.verification_status).toBe('proposed');

      const legacy = await client.query(
        `SELECT 1 FROM pg_indexes WHERE indexname = 'takeoff_planner_symbol_library_uq'`,
      );
      expect(legacy.rows).toHaveLength(1);
      const next = await client.query(
        `SELECT 1 FROM pg_indexes WHERE indexname = 'takeoff_planner_symbol_library_active_identity_uq'`,
      );
      expect(next.rows).toHaveLength(1);
    });
  });

  it('rejects verified without evidence, unknown-office verify, and unknown as default', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);

      await expect(
        client.exec(`UPDATE public.takeoff_design_offices SET is_default = true WHERE slug = 'unknown'`),
      ).rejects.toThrow(/unknown office cannot be the active default/i);

      await expect(
        client.exec(
          `UPDATE public.takeoff_planner_symbol_library
           SET verification_status = 'verified', verified_by_user_id = '${USER_A}', verified_at = now(),
               learned_from_kind = 'manual'
           WHERE id = '${LIB_UNKNOWN}'`,
        ),
      ).rejects.toThrow();

      await expect(
        client.exec(
          `UPDATE public.takeoff_planner_symbol_library
           SET verification_status = 'verified'
           WHERE id = '${LIB_A}'`,
        ),
      ).rejects.toThrow();

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET verification_status = 'verified',
             verified_by_user_id = '${USER_A}',
             verified_at = now(),
             learned_from_kind = 'analysis',
             learned_from_analysis_id = '${ANALYSIS_A}',
             attr_presence = 'not_applicable',
             dynamic_presence = 'not_applicable'
         WHERE id = '${LIB_A}'`,
      );
      const verified = (
        await client.query<{ verification_status: string; verified_by_user_id: string }>(
          `SELECT verification_status, verified_by_user_id FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(verified?.verification_status).toBe('verified');
      expect(verified?.verified_by_user_id).toBe(USER_A);

      await expect(
        client.exec(
          `UPDATE public.takeoff_planner_symbol_library SET attr_presence = 'nope' WHERE id = '${LIB_A}'`,
        ),
      ).rejects.toThrow();
    });
  });

  it('blocks cross-org library relations, missing project FK, duplicate overrides, and append-only history', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);

      const officeA = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
        )
      ).rows[0]!;
      const officeB = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_B}' AND slug = 'acme'`,
        )
      ).rows[0]!;

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_planner_symbol_library_aliases
            (organization_id, office_id, library_entry_id, alias_kind, alias_value)
           VALUES ('${ORG_A}', '${officeA.id}', '${LIB_B}', 'block_name', 'SOCKET')`,
        ),
      ).rejects.toThrow();

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_project_overrides
            (organization_id, project_id, office_id, library_entry_id, type_key)
           VALUES ('${ORG_A}', '${PROJECT_B}', '${officeA.id}', '${LIB_A}', 'power.socket.single')`,
        ),
      ).rejects.toThrow();

      await client.exec(
        `INSERT INTO public.takeoff_project_overrides
          (organization_id, project_id, office_id, library_entry_id, type_key, install_status_default)
         VALUES ('${ORG_A}', '${PROJECT_A}', '${officeA.id}', '${LIB_A}', 'power.socket.single', 'new')`,
      );
      await expect(
        client.exec(
          `INSERT INTO public.takeoff_project_overrides
            (organization_id, project_id, office_id, library_entry_id, type_key)
           VALUES ('${ORG_A}', '${PROJECT_A}', '${officeA.id}', '${LIB_A}', 'power.socket.dup')`,
        ),
      ).rejects.toThrow();

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_project_overrides
            (organization_id, project_id, office_id, signature_kind, signature, install_status_default)
           VALUES ('${ORG_A}', '${PROJECT_A}', '${officeA.id}', 'dwg-block', 'block:X', 'wired')`,
        ),
      ).rejects.toThrow();

      await client.exec(
        `INSERT INTO public.takeoff_planner_symbol_library_history
          (organization_id, office_id, library_entry_id, action, from_status, to_status)
         VALUES ('${ORG_A}', '${officeA.id}', '${LIB_A}', 'proposed', 'unverified', 'proposed')`,
      );
      await expect(
        client.exec(
          `UPDATE public.takeoff_planner_symbol_library_history SET action = 'verified'`,
        ),
      ).rejects.toThrow(/append-only/i);
      await expect(client.exec(`DELETE FROM public.takeoff_planner_symbol_library_history`)).rejects.toThrow(
        /append-only/i,
      );

      await expect(client.exec(`DELETE FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`)).rejects.toThrow();

      const policies = (
        await client.query<{ polname: string }>(
          `SELECT polname FROM pg_policy WHERE polrelid = 'public.takeoff_planner_symbol_library_history'::regclass`,
        )
      ).rows.map((row) => row.polname);
      expect(policies).toEqual(expect.arrayContaining(['takeoff_library_history_select', 'takeoff_library_history_insert']));
      expect(policies.some((name) => /update|delete/i.test(name) && name !== 'takeoff_library_history_service')).toBe(
        false,
      );

      await asAuthenticated(client, ORG_A, ['takeoff.view'], async () => {
        const visible = await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_planner_symbol_library_history`,
        );
        expect(visible.rows).toHaveLength(1);
        await expect(
          client.exec(
            `INSERT INTO public.takeoff_planner_symbol_library_history
              (organization_id, office_id, library_entry_id, action)
             VALUES ('${ORG_A}', '${officeA.id}', '${LIB_A}', 'updated')`,
          ),
        ).rejects.toBeTruthy();
      });

      await asAuthenticated(client, ORG_B, ['takeoff.view', 'takeoff.library.manage'], async () => {
        const hidden = await client.query(
          `SELECT id FROM public.takeoff_planner_symbol_library_history`,
        );
        expect(hidden.rows).toHaveLength(0);
        await expect(
          client.exec(
            `INSERT INTO public.takeoff_planner_symbol_library_aliases
              (organization_id, office_id, library_entry_id, alias_kind, alias_value)
             VALUES ('${ORG_A}', '${officeA.id}', '${LIB_A}', 'block_name', 'x')`,
          ),
        ).rejects.toBeTruthy();
      });

      await asAuthenticated(client, ORG_A, ['takeoff.library.manage'], async () => {
        await client.exec(
          `INSERT INTO public.takeoff_planner_symbol_library_aliases
            (organization_id, office_id, library_entry_id, alias_kind, alias_value)
           VALUES ('${ORG_A}', '${officeA.id}', '${LIB_A}', 'block_name', 'SOCKET')`,
        );
      });

      void officeB;
    });
  });

  it('versions templates without overwrite, blocks cross-org parent, and restores BOQ snapshots after library change', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);
      const officeA = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
        )
      ).rows[0]!;
      const officeB = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_B}' AND slug = 'acme'`,
        )
      ).rows[0]!;

      const templateV1 = 'c1c1c1c1-c1c1-41c1-81c1-c1c1c1c1c1c1';
      await client.exec(
        `INSERT INTO public.takeoff_boq_templates (id, organization_id, office_id, name, version, chapters, measurement_rules)
         VALUES ('${templateV1}', '${ORG_A}', '${officeA.id}', 'office-boq', 1, '[{"id":"ch-1"}]'::jsonb, '[]'::jsonb)`,
      );
      await expect(
        client.exec(
          `UPDATE public.takeoff_boq_templates SET chapters = '[{"id":"ch-2"}]'::jsonb WHERE id = '${templateV1}'`,
        ),
      ).rejects.toThrow(/immutable/i);
      await expect(client.exec(`DELETE FROM public.takeoff_boq_templates WHERE id = '${templateV1}'`)).rejects.toThrow(
        /archived/i,
      );
      await client.exec(
        `UPDATE public.takeoff_boq_templates SET archived_at = now() WHERE id = '${templateV1}'`,
      );

      const templateV2 = 'c2c2c2c2-c2c2-42c2-82c2-c2c2c2c2c2c2';
      await client.exec(
        `INSERT INTO public.takeoff_boq_templates
          (id, organization_id, office_id, name, version, chapters, parent_template_id)
         VALUES ('${templateV2}', '${ORG_A}', '${officeA.id}', 'office-boq', 2, '[{"id":"ch-1"}]'::jsonb, '${templateV1}')`,
      );

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_boq_templates
            (id, organization_id, office_id, name, version, parent_template_id)
           VALUES (gen_random_uuid(), '${ORG_B}', '${officeB.id}', 'stolen', 1, '${templateV1}')`,
        ),
      ).rejects.toThrow();

      await client.exec(
        `INSERT INTO public.takeoff_approvals (
           id, organization_id, project_id, analysis_id, boq_json, detections_hash,
           file_versions_json, rule_set_version, library_snapshot, catalog_snapshot,
           template_snapshot, rule_set_snapshot, engine_versions, approval_edits_json,
           detections_snapshot, linear_snapshot, contract_version, library_version_fingerprint
         ) VALUES (
           '${APPROVAL_A}', '${ORG_A}', '${PROJECT_A}', '${ANALYSIS_A}',
           '{"lines":[{"typeKey":"power.socket.single","quantity":4,"quantitySource":"measured"}]}'::jsonb,
           'hash-1', '{"file-1":"abc"}'::jsonb, 1,
           '[{"id":"${LIB_A}","typeKey":"power.socket.single"}]'::jsonb,
           '[{"key":"power.socket.single"}]'::jsonb,
           '{"id":"${templateV1}","version":1}'::jsonb,
           '{"version":1,"rules":[]}'::jsonb,
           '{"contractVersion":2}'::jsonb,
           '[{"op":"confirm","detectionIds":["d1"]}]'::jsonb,
           '[{"id":"d1","typeKey":"power.socket.single"}]'::jsonb,
           '[]'::jsonb,
           2,
           'fp-1'
         )`,
      );

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library SET type_key = 'light.recessed', version = version + 1 WHERE id = '${LIB_A}'`,
      );
      await client.exec(
        `INSERT INTO public.takeoff_boq_templates (id, organization_id, office_id, name, version, chapters)
         VALUES (gen_random_uuid(), '${ORG_A}', '${officeA.id}', 'office-boq', 3, '[{"id":"changed"}]'::jsonb)`,
      );

      const restored = (
        await client.query<{
          library_snapshot: { typeKey: string }[];
          template_snapshot: { version: number };
          boq_json: { lines: { typeKey: string }[] };
        }>(
          `SELECT library_snapshot, template_snapshot, boq_json FROM public.takeoff_approvals WHERE id = '${APPROVAL_A}'`,
        )
      ).rows[0];
      expect(restored?.library_snapshot[0]?.typeKey).toBe('power.socket.single');
      expect(restored?.template_snapshot.version).toBe(1);
      expect(restored?.boq_json.lines[0]?.typeKey).toBe('power.socket.single');

      await expect(
        client.exec(
          `UPDATE public.takeoff_approvals SET library_snapshot = '[]'::jsonb WHERE id = '${APPROVAL_A}'`,
        ),
      ).rejects.toThrow(/immutable/i);

      const live = (
        await client.query<{ type_key: string }>(
          `SELECT type_key FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(live?.type_key).toBe('light.recessed');
    });
  });

  it('optimistic lock style update touches zero rows when version is stale; 0221 reverse recreates legacy unique', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);

      const first = await client.query(
        `UPDATE public.takeoff_planner_symbol_library
         SET version = version + 1, updated_at = now()
         WHERE id = '${LIB_A}' AND version = 1
         RETURNING version`,
      );
      expect(first.rows).toHaveLength(1);
      const stale = await client.query(
        `UPDATE public.takeoff_planner_symbol_library
         SET version = version + 1
         WHERE id = '${LIB_A}' AND version = 1
         RETURNING version`,
      );
      expect(stale.rows).toHaveLength(0);

      await client.exec(sql0221);
      const dropped = await client.query(
        `SELECT 1 FROM pg_indexes WHERE indexname = 'takeoff_planner_symbol_library_uq'`,
      );
      expect(dropped.rows).toHaveLength(0);
      await client.exec(sql0221Reverse);
      const restored = await client.query(
        `SELECT 1 FROM pg_indexes WHERE indexname = 'takeoff_planner_symbol_library_uq'`,
      );
      expect(restored.rows).toHaveLength(1);
    });
  });

  it('requires fingerprints, sources, and re-verification; analysis/user delete keep history', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);
      const officeA = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
        )
      ).rows[0]!;

      await expect(
        client.exec(
          `UPDATE public.takeoff_planner_symbol_library
           SET verification_status = 'verified', verified_by_user_id = '${USER_A}', verified_at = now(),
               learned_from_kind = 'manual', attr_presence = 'present', attr_fingerprint = ''
           WHERE id = '${LIB_A}'`,
        ),
      ).rejects.toThrow();

      await expect(
        client.exec(
          `UPDATE public.takeoff_planner_symbol_library
           SET verification_status = 'verified', verified_by_user_id = '${USER_A}', verified_at = now(),
               learned_from_kind = 'manual', dynamic_presence = 'present', dynamic_state = ''
           WHERE id = '${LIB_A}'`,
        ),
      ).rejects.toThrow();

      await expect(
        client.exec(
          `UPDATE public.takeoff_planner_symbol_library
           SET verification_status = 'verified', verified_by_user_id = '${USER_A}', verified_at = now(),
               learned_from_kind = 'analysis', learned_from_analysis_id = NULL
           WHERE id = '${LIB_A}'`,
        ),
      ).rejects.toThrow();

      await expect(
        client.exec(
          `UPDATE public.takeoff_planner_symbol_library
           SET verification_status = 'verified', verified_by_user_id = '${USER_A}', verified_at = now(),
               learned_from_kind = 'library_import', learned_from_analysis_id = NULL, learned_from_job_id = NULL
           WHERE id = '${LIB_A}'`,
        ),
      ).rejects.toThrow();

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET verification_status = 'verified',
             verified_by_user_id = '${USER_A}',
             verified_at = now(),
             learned_from_kind = 'manual',
             attr_presence = 'not_applicable',
             dynamic_presence = 'not_applicable',
             attr_fingerprint = '',
             dynamic_state = ''
         WHERE id = '${LIB_A}'`,
      );

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET type_key = 'power.socket.duplex'
         WHERE id = '${LIB_A}'`,
      );
      const afterIdentity = (
        await client.query<{ verification_status: string; verified_by_user_id: string | null }>(
          `SELECT verification_status, verified_by_user_id FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(afterIdentity?.verification_status).toBe('unverified');
      expect(afterIdentity?.verified_by_user_id).toBeNull();

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET verification_status = 'verified',
             verified_by_user_id = '${USER_A}',
             verified_at = now(),
             learned_from_kind = 'analysis',
             learned_from_analysis_id = '${ANALYSIS_A}',
             attr_presence = 'not_applicable',
             dynamic_presence = 'not_applicable'
         WHERE id = '${LIB_A}'`,
      );
      await client.exec(`DELETE FROM public.takeoff_analyses WHERE id = '${ANALYSIS_A}'`);
      const afterAnalysisDelete = (
        await client.query<{
          verification_status: string;
          learned_from_kind: string;
          learned_from_analysis_id: string | null;
        }>(
          `SELECT verification_status, learned_from_kind, learned_from_analysis_id
           FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(afterAnalysisDelete?.verification_status).toBe('verified');
      expect(afterAnalysisDelete?.learned_from_kind).toBe('manual');
      expect(afterAnalysisDelete?.learned_from_analysis_id).toBeNull();

      await client.exec(`DELETE FROM public.profiles WHERE id = '${USER_A}'`);
      const afterUserDelete = (
        await client.query<{ verification_status: string; verified_by_user_id: string | null; verified_at: string | null }>(
          `SELECT verification_status, verified_by_user_id, verified_at
           FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(afterUserDelete?.verification_status).toBe('verified');
      expect(afterUserDelete?.verified_by_user_id).toBeNull();
      expect(afterUserDelete?.verified_at).toBeTruthy();

      await client.exec(
        `UPDATE public.takeoff_design_offices SET is_default = true
         WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
      );
      await client.exec(
        `INSERT INTO public.takeoff_planner_symbol_library
          (id, organization_id, planner_key, signature_kind, signature, type_key)
         VALUES (gen_random_uuid(), '${ORG_A}', 'gamma', 'dwg-block', 'block:G', 'power.socket.single')`,
      );
      await applyChain(client);
      const gamma = (
        await client.query<{ is_default: boolean }>(
          `SELECT is_default FROM public.takeoff_design_offices
           WHERE organization_id = '${ORG_A}' AND slug = 'gamma'`,
        )
      ).rows[0];
      expect(gamma?.is_default).toBe(false);
      const acmeDefault = (
        await client.query<{ is_default: boolean }>(
          `SELECT is_default FROM public.takeoff_design_offices
           WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
        )
      ).rows[0];
      expect(acmeDefault?.is_default).toBe(true);
      void officeA;
    });
  });

  it('requires office on relations, blocks NULL uniqueness bypass, and scopes project overrides', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);
      const officeA = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
        )
      ).rows[0]!;
      const officeBeta = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'beta'`,
        )
      ).rows[0]!;

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_planner_symbol_library_aliases
            (organization_id, library_entry_id, alias_kind, alias_value)
           VALUES ('${ORG_A}', '${LIB_A}', 'block_name', 'NULL-BYPASS')`,
        ),
      ).rejects.toThrow();

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_project_overrides
            (organization_id, project_id, office_id, signature_kind, signature)
           VALUES ('${ORG_A}', '${PROJECT_A}', '${officeA.id}', 'dwg-block', NULL)`,
        ),
      ).rejects.toThrow();

      await client.exec(
        `INSERT INTO public.takeoff_project_overrides
          (organization_id, project_id, office_id, library_entry_id, type_key)
         VALUES ('${ORG_A}', '${PROJECT_A}', '${officeA.id}', '${LIB_A}', 'power.socket.single')`,
      );
      await expect(
        client.exec(
          `INSERT INTO public.takeoff_project_overrides
            (organization_id, project_id, office_id, signature_kind, signature, geometry_hash)
           VALUES ('${ORG_A}', '${PROJECT_A}', '${officeA.id}', 'dwg-block', 'block:SOCKET',
                   (SELECT geometry_hash FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'))`,
        ),
      ).rejects.toThrow();

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_project_overrides
            (organization_id, project_id, office_id, signature_kind, signature, geometry_hash,
             verification_status, verified_at)
           VALUES ('${ORG_A}', '${PROJECT_C}', '${officeA.id}', 'dwg-block', 'block:Y', 'geomhash8',
                   'verified', now())`,
        ),
      ).rejects.toThrow();

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_planner_symbol_library_aliases
            (organization_id, office_id, library_entry_id, alias_kind, alias_value)
           VALUES ('${ORG_A}', '${officeBeta.id}', '${LIB_A}', 'block_name', 'OFFICE-MISMATCH')`,
        ),
      ).rejects.toThrow();

      await client.exec(
        `INSERT INTO public.takeoff_planner_symbol_library_history
          (organization_id, office_id, library_entry_id, action)
         VALUES ('${ORG_A}', '${officeA.id}', '${LIB_A}', 'updated')`,
      );
      await expect(
        client.exec(
          `UPDATE public.takeoff_planner_symbol_library SET office_id = '${officeBeta.id}' WHERE id = '${LIB_A}'`,
        ),
      ).rejects.toThrow(/relations exist/i);

      await asAuthenticated(
        client,
        ORG_A,
        ['takeoff.view', 'takeoff.library.manage'],
        async () => {
          const visible = await client.query<{ id: string }>(
            `SELECT id FROM public.takeoff_project_overrides WHERE project_id = '${PROJECT_A}'`,
          );
          expect(visible.rows.length).toBeGreaterThan(0);
          await expect(
            client.exec(
              `INSERT INTO public.takeoff_project_overrides
                (organization_id, project_id, office_id, signature_kind, signature, geometry_hash)
               VALUES ('${ORG_A}', '${PROJECT_C}', '${officeA.id}', 'dwg-block', 'block:C', 'geomhash8')`,
            ),
          ).rejects.toBeTruthy();
        },
        [PROJECT_A],
      );
    });
  });

  it('blocks null office templates, cross-office parents, archived version clash, and incomplete restore snapshots', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);
      const officeA = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
        )
      ).rows[0]!;
      const officeBeta = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'beta'`,
        )
      ).rows[0]!;

      const attached = (
        await client.query<{ tgname: string }>(
          `SELECT t.tgname
           FROM pg_trigger t
           JOIN pg_proc p ON p.oid = t.tgfoid
           WHERE t.tgrelid = 'public.takeoff_approvals'::regclass
             AND p.proname = 'takeoff_approvals_guard'
             AND NOT t.tgisinternal`,
        )
      ).rows;
      expect(attached).toHaveLength(1);

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_boq_templates (organization_id, name, version, chapters)
           VALUES ('${ORG_A}', 'no-office', 1, '[]'::jsonb)`,
        ),
      ).rejects.toThrow();

      const parentId = 'd1d1d1d1-d1d1-41d1-81d1-d1d1d1d1d1d1';
      await client.exec(
        `INSERT INTO public.takeoff_boq_templates (id, organization_id, office_id, name, version, chapters)
         VALUES ('${parentId}', '${ORG_A}', '${officeA.id}', 'office-boq', 1, '[{"id":"ch-1"}]'::jsonb)`,
      );
      await expect(
        client.exec(
          `INSERT INTO public.takeoff_boq_templates
            (organization_id, office_id, name, version, parent_template_id)
           VALUES ('${ORG_A}', '${officeBeta.id}', 'stolen-office', 1, '${parentId}')`,
        ),
      ).rejects.toThrow();

      await client.exec(
        `UPDATE public.takeoff_boq_templates SET archived_at = now() WHERE id = '${parentId}'`,
      );
      await expect(
        client.exec(
          `INSERT INTO public.takeoff_boq_templates (organization_id, office_id, name, version, chapters)
           VALUES ('${ORG_A}', '${officeA.id}', 'office-boq', 1, '[{"id":"ch-1"}]'::jsonb)`,
        ),
      ).rejects.toThrow();

      await client.exec(
        `INSERT INTO public.takeoff_approvals (
           id, organization_id, project_id, analysis_id, boq_json, detections_hash,
           file_versions_json, rule_set_version, restore_complete
         ) VALUES (
           gen_random_uuid(), '${ORG_A}', '${PROJECT_A}', '${ANALYSIS_A}',
           '{"legacy":true}'::jsonb, 'hash-old', '{}'::jsonb, 1, false
         )`,
      );
      await expect(
        client.exec(
          `INSERT INTO public.takeoff_approvals (
             organization_id, project_id, analysis_id, boq_json, detections_hash,
             file_versions_json, rule_set_version, restore_complete
           ) VALUES (
             '${ORG_A}', '${PROJECT_A}', '${ANALYSIS_A}',
             '{}'::jsonb, 'hash-new', '{}'::jsonb, 1, true
           )`,
        ),
      ).rejects.toThrow(/restore_complete/i);

      await client.exec(
        `INSERT INTO public.takeoff_approvals (
           organization_id, project_id, analysis_id, boq_json, detections_hash,
           file_versions_json, rule_set_version, restore_complete,
           library_snapshot, catalog_snapshot, detections_snapshot, approval_edits_json,
           linear_snapshot, rule_set_snapshot, engine_versions, template_snapshot
         ) VALUES (
           '${ORG_A}', '${PROJECT_A}', '${ANALYSIS_A}',
           '{"lines":[]}'::jsonb, 'hash-ok', '{}'::jsonb, 1, true,
           '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
           '[]'::jsonb, '{"id":"default-count-each-v1","version":1}'::jsonb, '{}'::jsonb, '{}'::jsonb
         )`,
      );
    });
  });

  it('strips library verification on template geometryHash and planner_key, and keeps label verified', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);
      const officeA = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
        )
      ).rows[0]!;

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET verification_status = 'verified',
             verified_by_user_id = '${USER_A}',
             verified_at = now(),
             learned_from_kind = 'manual',
             attr_presence = 'not_applicable',
             dynamic_presence = 'not_applicable'
         WHERE id = '${LIB_A}'`,
      );

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET template = jsonb_set(template, '{geometryHash}', '"block:*geom:bbbbbbbb"'::jsonb)
         WHERE id = '${LIB_A}'`,
      );
      const afterTemplate = (
        await client.query<{
          verification_status: string;
          verified_by_user_id: string | null;
          verified_at: string | null;
          geometry_hash: string;
        }>(
          `SELECT verification_status, verified_by_user_id, verified_at, geometry_hash
           FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(afterTemplate?.verification_status).toBe('unverified');
      expect(afterTemplate?.verified_by_user_id).toBeNull();
      expect(afterTemplate?.verified_at).toBeNull();
      expect(afterTemplate?.geometry_hash).toBe('block:*geom:aaaaaaaa');

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET verification_status = 'verified',
             verified_by_user_id = '${USER_A}',
             verified_at = now()
         WHERE id = '${LIB_A}'`,
      );
      const contradicted = (
        await client.query<{ verification_status: string }>(
          `SELECT verification_status FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(contradicted?.verification_status).toBe('unverified');

      await client.exec(
        `INSERT INTO public.takeoff_planner_symbol_library
          (id, organization_id, planner_key, office_id, signature_kind, signature, type_key,
           template, geometry_hash, learned_from_kind)
         VALUES (
           '${LIB_FRESH}', '${ORG_A}', 'gamma', '${officeA.id}', 'dwg-block', 'block:FRESH',
           'power.socket.single',
           '{"geometryHash":"block:*geom:cccccccc","colorHex":"#fff"}'::jsonb,
           'block:*geom:cccccccc',
           'manual'
         )`,
      );
      const inserted = (
        await client.query<{ verification_status: string }>(
          `SELECT verification_status FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_FRESH}'`,
        )
      ).rows[0];
      expect(inserted?.verification_status).toBe('unverified');

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET verification_status = 'verified',
             verified_by_user_id = '${USER_A}',
             verified_at = now(),
             learned_from_kind = 'manual'
         WHERE id = '${LIB_FRESH}'`,
      );
      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET label = 'single socket'
         WHERE id = '${LIB_FRESH}'`,
      );
      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET template = template || '{"colorHex":"#112233"}'::jsonb
         WHERE id = '${LIB_FRESH}'`,
      );
      const display = (
        await client.query<{ verification_status: string; verified_by_user_id: string | null; label: string }>(
          `SELECT verification_status, verified_by_user_id, label
           FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_FRESH}'`,
        )
      ).rows[0];
      expect(display?.verification_status).toBe('verified');
      expect(display?.verified_by_user_id).toBe(USER_A);
      expect(display?.label).toBe('single socket');

      await client.exec(
        `UPDATE public.takeoff_planner_symbol_library
         SET planner_key = 'delta'
         WHERE id = '${LIB_FRESH}'`,
      );
      const afterPlanner = (
        await client.query<{ verification_status: string; verified_by_user_id: string | null; planner_key: string }>(
          `SELECT verification_status, verified_by_user_id, planner_key
           FROM public.takeoff_planner_symbol_library WHERE id = '${LIB_FRESH}'`,
        )
      ).rows[0];
      expect(afterPlanner?.planner_key).toBe('delta');
      expect(afterPlanner?.verification_status).toBe('unverified');
      expect(afterPlanner?.verified_by_user_id).toBeNull();
    });
  });

  it('strips a verified override on professional change, rejects a contradicting signature, and keeps history when the verifier is deleted', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);
      const officeA = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
        )
      ).rows[0]!;

      await client.exec(
        `INSERT INTO public.takeoff_project_overrides
          (organization_id, project_id, office_id, library_entry_id, type_key,
           verification_status, verified_by_user_id, verified_at)
         VALUES (
           '${ORG_A}', '${PROJECT_A}', '${officeA.id}', '${LIB_A}', 'power.socket.single',
           'verified', '${USER_A}', now()
         )`,
      );
      const copied = (
        await client.query<{ signature: string; verification_status: string }>(
          `SELECT signature, verification_status FROM public.takeoff_project_overrides
           WHERE project_id = '${PROJECT_A}' AND library_entry_id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(copied?.signature).toBe('block:SOCKET');
      expect(copied?.verification_status).toBe('verified');

      await client.exec(
        `UPDATE public.takeoff_project_overrides
         SET type_key = 'power.socket.duplex'
         WHERE project_id = '${PROJECT_A}' AND library_entry_id = '${LIB_A}'`,
      );
      const afterType = (
        await client.query<{
          verification_status: string;
          verified_by_user_id: string | null;
          verified_at: string | null;
          type_key: string;
        }>(
          `SELECT verification_status, verified_by_user_id, verified_at, type_key
           FROM public.takeoff_project_overrides
           WHERE project_id = '${PROJECT_A}' AND library_entry_id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(afterType?.type_key).toBe('power.socket.duplex');
      expect(afterType?.verification_status).toBe('unverified');
      expect(afterType?.verified_by_user_id).toBeNull();
      expect(afterType?.verified_at).toBeNull();

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_project_overrides
            (organization_id, project_id, office_id, library_entry_id, signature)
           VALUES ('${ORG_A}', '${PROJECT_C}', '${officeA.id}', '${LIB_A}', 'block:NOT-SOCKET')`,
        ),
      ).rejects.toThrow(/contradicts the linked library/i);

      await expect(
        client.exec(
          `INSERT INTO public.takeoff_project_overrides
            (organization_id, project_id, office_id, library_entry_id, geometry_hash)
           VALUES ('${ORG_A}', '${PROJECT_C}', '${officeA.id}', '${LIB_A}', 'not-the-library-hash')`,
        ),
      ).rejects.toThrow(/contradicts the linked library/i);

      await client.exec(
        `INSERT INTO public.takeoff_project_overrides
          (organization_id, project_id, office_id, library_entry_id,
           verification_status, verified_by_user_id, verified_at, install_status_default)
         VALUES (
           '${ORG_A}', '${PROJECT_C}', '${officeA.id}', '${LIB_A}',
           'verified', '${USER_A}', now(), 'new'
         )`,
      );
      await client.exec(
        `UPDATE public.takeoff_project_overrides
         SET install_status_default = 'existing'
         WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
      );
      const afterInstall = (
        await client.query<{ verification_status: string; install_status_default: string }>(
          `SELECT verification_status, install_status_default
           FROM public.takeoff_project_overrides
           WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(afterInstall?.install_status_default).toBe('existing');
      expect(afterInstall?.verification_status).toBe('unverified');

      await client.exec(
        `UPDATE public.takeoff_project_overrides
         SET verification_status = 'verified', verified_by_user_id = '${USER_A}', verified_at = now()
         WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
      );
      await client.exec(
        `UPDATE public.takeoff_project_overrides
         SET exclude = true
         WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
      );
      const afterExclude = (
        await client.query<{ verification_status: string; exclude: boolean }>(
          `SELECT verification_status, exclude
           FROM public.takeoff_project_overrides
           WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(afterExclude?.exclude).toBe(true);
      expect(afterExclude?.verification_status).toBe('unverified');

      await client.exec(
        `UPDATE public.takeoff_project_overrides
         SET verification_status = 'verified', verified_by_user_id = '${USER_A}', verified_at = now()
         WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
      );
      await client.exec(
        `UPDATE public.takeoff_project_overrides
         SET exclude = false
         WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
      );
      const included = (
        await client.query<{ verification_status: string; verified_at: string | null; exclude: boolean }>(
          `SELECT verification_status, verified_at, exclude
           FROM public.takeoff_project_overrides
           WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(included?.exclude).toBe(false);
      expect(included?.verification_status).toBe('unverified');
      expect(included?.verified_at).toBeNull();

      await client.exec(
        `UPDATE public.takeoff_project_overrides
         SET verification_status = 'verified', verified_by_user_id = '${USER_A}', verified_at = now()
         WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
      );
      await client.exec(
        `INSERT INTO public.takeoff_planner_symbol_library_history
          (organization_id, office_id, library_entry_id, action, created_by_user_id)
         VALUES ('${ORG_A}', '${officeA.id}', '${LIB_A}', 'verified', '${USER_A}')`,
      );

      await client.exec(`DELETE FROM public.profiles WHERE id = '${USER_A}'`);

      const afterUser = (
        await client.query<{
          verification_status: string;
          verified_by_user_id: string | null;
          verified_at: string | null;
        }>(
          `SELECT verification_status, verified_by_user_id, verified_at
           FROM public.takeoff_project_overrides
           WHERE project_id = '${PROJECT_C}' AND library_entry_id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(afterUser?.verification_status).toBe('verified');
      expect(afterUser?.verified_by_user_id).toBeNull();
      expect(afterUser?.verified_at).toBeTruthy();

      const history = (
        await client.query<{ action: string; created_by_user_id: string | null }>(
          `SELECT action, created_by_user_id FROM public.takeoff_planner_symbol_library_history
           WHERE library_entry_id = '${LIB_A}'`,
        )
      ).rows[0];
      expect(history?.action).toBe('verified');
      expect(history?.created_by_user_id).toBeNull();

      await expect(
        client.exec(`UPDATE public.takeoff_planner_symbol_library_history SET action = 'updated'`),
      ).rejects.toThrow(/append-only/i);
      await expect(client.exec(`DELETE FROM public.takeoff_planner_symbol_library_history`)).rejects.toThrow(
        /append-only/i,
      );
    });
  });

  it('requires restorable BOQ lines and detection identities, and still accepts empty or historical snapshots', async () => {
    await withRawPglite(async (client) => {
      await seedBase(client);
      await applyChain(client);
      const officeA = (
        await client.query<{ id: string }>(
          `SELECT id FROM public.takeoff_design_offices WHERE organization_id = '${ORG_A}' AND slug = 'acme'`,
        )
      ).rows[0]!;

      const insertApproval = async (
        boq: string,
        detections: string,
        linear: string,
        restoreComplete: boolean,
        analysisId: string = ANALYSIS_A,
        approvedBy: string | null = USER_A,
        extras: {
          catalog?: string;
          ruleSet?: string;
          library?: string;
          fingerprint?: string | null;
          template?: string;
        } = {},
      ) => {
        const catalog = extras.catalog ?? '[]';
        const ruleSet = extras.ruleSet ?? '{"id":"default-count-each-v1","version":1}';
        const library = extras.library ?? '[]';
        const template = extras.template ?? '{}';
        const fingerprintSql =
          extras.fingerprint == null ? 'NULL' : `'${extras.fingerprint.replaceAll("'", "''")}'`;
        const sqlJson = (value: string) => `'${value.replaceAll("'", "''")}'::jsonb`;
        await client.exec(
          `INSERT INTO public.takeoff_approvals (
             organization_id, project_id, analysis_id, boq_json, detections_hash,
             file_versions_json, rule_set_version, restore_complete,
             library_snapshot, catalog_snapshot, detections_snapshot, approval_edits_json,
             linear_snapshot, rule_set_snapshot, engine_versions, template_snapshot,
             approved_by_user_id, library_version_fingerprint
           ) VALUES (
             '${ORG_A}', '${PROJECT_A}', '${analysisId}',
             ${sqlJson(boq)},
             'hash-${analysisId.slice(0, 8)}-${restoreComplete}-${boq.length}-${detections.length}-${linear.length}-${catalog.length}-${library.length}-${fingerprintSql.length}',
             '{}'::jsonb, 1, ${restoreComplete},
             ${sqlJson(library)}, ${sqlJson(catalog)},
             ${sqlJson(detections)},
             '[]'::jsonb,
             ${sqlJson(linear)},
             ${sqlJson(ruleSet)}, '{}'::jsonb, ${sqlJson(template)},
             ${approvedBy ? `'${approvedBy}'` : 'NULL'},
             ${fingerprintSql}
           )`,
        );
      };

      await insertApproval('{"legacy":true}', '[]', '[]', false);
      await insertApproval('{"lines":[]}', '[]', '[]', true);

      await expect(insertApproval('{"lines":{}}', '[]', '[]', true)).rejects.toThrow(/restore_complete/i);
      await expect(insertApproval(boqWithLines('{}'), '[]', '[]', true)).rejects.toThrow(/restore_complete/i);
      await expect(insertApproval(boqWithLines(DEVICE_LINE), '[]', '[]', true)).rejects.toThrow(/detections_snapshot/i);
      await expect(
        insertApproval(boqWithLines(DEVICE_LINE), '[{"id":"d1"}]', '[]', true, ANALYSIS_A, USER_A, {
          ruleSet: '{}',
        }),
      ).rejects.toThrow(/rule-set/i);
      await expect(
        insertApproval(boqWithLines(DEVICE_LINE), '[{"id":"d1"}]', '[]', true),
      ).rejects.toThrow(/catalog_snapshot/i);
      await insertApproval(boqWithLines(DEVICE_LINE), '[{"id":"d1","typeKey":"power.socket.single"}]', '[]', true, ANALYSIS_A, USER_A, {
        catalog: '[{"key":"power.socket.single"}]',
      });

      await expect(insertApproval(boqWithLines(LENGTH_LINE), '[]', '[]', true)).rejects.toThrow(/linear_snapshot/i);
      await insertApproval(boqWithLines(LENGTH_LINE), '[]', '[{"id":"run-1","lengthMeters":3.5}]', true);

      await expect(
        insertApproval(
          boqWithLines(DEVICE_LINE),
          '[{"id":"d1","classifiedBy":"library","geometryHash":"block:*geom:aaaaaaaa"}]',
          '[]',
          true,
          ANALYSIS_A,
          USER_A,
          { catalog: '[{"key":"power.socket.single"}]' },
        ),
      ).rejects.toThrow(/library_snapshot/i);
      await expect(
        insertApproval(
          boqWithLines(DEVICE_LINE),
          '[{"id":"d1","geometryHash":"block:*geom:aaaaaaaa"}]',
          '[]',
          true,
          ANALYSIS_A,
          USER_A,
          { catalog: '[{"key":"power.socket.single"}]' },
        ),
      ).rejects.toThrow(/library_snapshot/i);
      await expect(
        insertApproval(
          boqWithLines(DEVICE_LINE),
          '[{"id":"d1","classifiedBy":"library","geometryHash":"block:*geom:aaaaaaaa","libraryEntryId":"lib-1"}]',
          '[]',
          true,
          ANALYSIS_A,
          USER_A,
          {
            catalog: '[{"key":"power.socket.single"}]',
            library: '[{"id":"lib-1","geometryHash":"block:*geom:aaaaaaaa"}]',
          },
        ),
      ).rejects.toThrow(/library_version_fingerprint/i);
      await insertApproval(
        boqWithLines(DEVICE_LINE),
        '[{"id":"d1","classifiedBy":"library","geometryHash":"block:*geom:aaaaaaaa","libraryEntryId":"lib-1"}]',
        '[]',
        true,
        ANALYSIS_A,
        USER_A,
        {
          catalog: '[{"key":"power.socket.single"}]',
          library: '[{"id":"lib-1","geometryHash":"block:*geom:aaaaaaaa"}]',
          fingerprint: 'used-library-v1',
        },
      );
      await insertApproval('{"lines":[]}', '[]', '[]', true, ANALYSIS_A, USER_A, {
        template: '{"id":"tpl-1"}',
      });
      await expect(
        insertApproval('{"lines":[]}', '[]', '[]', true, ANALYSIS_A, USER_A, {
          template: '{"chapters":{}}',
        }),
      ).rejects.toThrow(/chapters/i);
      await expect(
        insertApproval('{"lines":[]}', '[]', '[]', true, ANALYSIS_A, USER_A, {
          template: '{"note":"not-a-template"}',
        }),
      ).rejects.toThrow(/template_snapshot/i);
      await insertApproval('{"lines":[]}', '[]', '[]', true, ANALYSIS_A, USER_A, {
        template: '{"id":"tpl-1","chapters":[{"id":"ch-1"}]}',
      });

      const templateId = 'e1e1e1e1-e1e1-41e1-81e1-e1e1e1e1e1e1';
      await client.exec(
        `INSERT INTO public.takeoff_boq_templates
          (id, organization_id, office_id, name, version, chapters, created_by_user_id)
         VALUES ('${templateId}', '${ORG_A}', '${officeA.id}', 'archive-me', 1, '[]'::jsonb, '${USER_A}')`,
      );

      await client.exec(`DELETE FROM public.profiles WHERE id = '${USER_A}'`);
      const approver = (
        await client.query<{ approved_by_user_id: string | null; boq_json: { legacy?: boolean } }>(
          `SELECT approved_by_user_id, boq_json FROM public.takeoff_approvals
           WHERE boq_json = '{"legacy":true}'::jsonb`,
        )
      ).rows[0];
      expect(approver?.approved_by_user_id).toBeNull();
      expect(approver?.boq_json.legacy).toBe(true);
      const author = (
        await client.query<{ created_by_user_id: string | null }>(
          `SELECT created_by_user_id FROM public.takeoff_boq_templates WHERE id = '${templateId}'`,
        )
      ).rows[0];
      expect(author?.created_by_user_id).toBeNull();

      await client.exec(
        `UPDATE public.takeoff_boq_templates SET archived_at = now() WHERE id = '${templateId}'`,
      );
      const archived = (
        await client.query<{ archived_at: string | null }>(
          `SELECT archived_at FROM public.takeoff_boq_templates WHERE id = '${templateId}'`,
        )
      ).rows[0];
      expect(archived?.archived_at).toBeTruthy();

      await expect(
        client.exec(
          `UPDATE public.takeoff_approvals SET boq_json = '{"lines":[]}'::jsonb
           WHERE boq_json = '{"legacy":true}'::jsonb`,
        ),
      ).rejects.toThrow(/immutable/i);

      await client.exec(
        `INSERT INTO public.takeoff_analyses (id, organization_id, project_id, planner_key, name)
         VALUES ('${ANALYSIS_B}', '${ORG_A}', '${PROJECT_A}', 'acme', 'A2')`,
      );
      await client.exec(
        `CREATE UNIQUE INDEX takeoff_analyses_id_org_project_test_uq
           ON public.takeoff_analyses (id, organization_id, project_id)`,
      );
      await client.exec(
        `ALTER TABLE public.takeoff_approvals
           ADD CONSTRAINT takeoff_approvals_analysis_fk
           FOREIGN KEY (analysis_id, organization_id, project_id)
           REFERENCES public.takeoff_analyses (id, organization_id, project_id)
           ON DELETE CASCADE`,
      );
      await insertApproval('{"source":true}', '[]', '[]', false, ANALYSIS_B, null);
      await client.exec(`DELETE FROM public.takeoff_analyses WHERE id = '${ANALYSIS_B}'`);
      const cascaded = await client.query(
        `SELECT id FROM public.takeoff_approvals WHERE analysis_id = '${ANALYSIS_B}'`,
      );
      expect(cascaded.rows).toHaveLength(0);

      await expect(
        client.exec(`DELETE FROM public.takeoff_approvals WHERE boq_json = '{"legacy":true}'::jsonb`),
      ).rejects.toThrow(/immutable/i);
    });
  });
});
