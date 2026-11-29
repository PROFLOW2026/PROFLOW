-- 0220_takeoff_boq_templates.sql
-- PREPARED ONLY. Do not apply to Production or any shared database without separate Owner approval.
--
-- SCHEMA:
--   takeoff_boq_templates — versioned, archive-not-delete office BOQ templates.
--   UNIQUE (organization_id, id) for composite FKs (parent version restore).
--   UNIQUE (organization_id, office_id, name, version) including archived rows.
--   takeoff_approvals snapshot columns — full copies used to produce the BOQ,
--   not fingerprints alone. library_version_fingerprint is an integrity check
--   over library_snapshot, not a substitute for it.
-- DATA MUTATION: existing approval rows receive empty jsonb snapshots (additive
--   defaults). No rewrite of boq_json / detections_hash / file_versions_json.
--   restore_complete requires boq_json.lines to be an array. A non-empty line must
--   carry the keys freezeApprovedBoq / boqSchema.safeParse reads. Empty lines are
--   allowed. detections_snapshot may be empty only when no non-length line cites a
--   detection id. Length-line ids are matched against linear_snapshot (approve stores
--   runs there, not in detections_snapshot).
--   restore_complete also requires the versions actually used:
--     rule_set_snapshot.id + version matching rule_set_version (empty {} is not enough);
--     catalog_snapshot contains every non-null BOQ line typeKey as {key};
--     library_snapshot matches a detection with classifiedBy=library or a
--     geometryHash (empty array allowed when neither is present);
--     library_version_fingerprint required when the library snapshot is non-empty;
--     template_snapshot {} means no office template; a present id must be text
--     and a present chapters value must be an array.
--   restore_complete=false may stay empty.
--   Profile delete may SET NULL approved_by_user_id and template created_by_user_id.
--   That nulling is the only user-column change the immutable guards allow.
-- RLS: takeoff.view / takeoff.manage, same pattern as takeoff_rule_sets.
-- Journal idx 216.
-- LEGACY unique takeoff_planner_symbol_library_uq is NOT dropped here.

CREATE TABLE IF NOT EXISTS public.takeoff_boq_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  office_id uuid NOT NULL,
  name text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  chapters jsonb NOT NULL DEFAULT '[]'::jsonb,
  measurement_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_xlsx_sha256 text,
  source_storage_file_id uuid,
  parent_template_id uuid,
  archived_at timestamptz,
  created_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.takeoff_boq_templates
  ADD COLUMN IF NOT EXISTS measurement_rules jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS source_xlsx_sha256 text,
  ADD COLUMN IF NOT EXISTS source_storage_file_id uuid,
  ADD COLUMN IF NOT EXISTS parent_template_id uuid,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS takeoff_boq_templates_org_id_uq
  ON public.takeoff_boq_templates (organization_id, id);

ALTER TABLE public.takeoff_boq_templates
  ALTER COLUMN office_id SET NOT NULL;

DROP INDEX IF EXISTS public.takeoff_boq_templates_active_version_uq;
CREATE UNIQUE INDEX IF NOT EXISTS takeoff_boq_templates_version_uq
  ON public.takeoff_boq_templates (organization_id, office_id, name, version);

CREATE INDEX IF NOT EXISTS takeoff_boq_templates_office_idx
  ON public.takeoff_boq_templates (organization_id, office_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_boq_templates_office_fk'
  ) THEN
    ALTER TABLE public.takeoff_boq_templates
      ADD CONSTRAINT takeoff_boq_templates_office_fk
      FOREIGN KEY (organization_id, office_id)
      REFERENCES public.takeoff_design_offices (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_boq_templates_parent_fk'
  ) THEN
    ALTER TABLE public.takeoff_boq_templates
      ADD CONSTRAINT takeoff_boq_templates_parent_fk
      FOREIGN KEY (organization_id, parent_template_id)
      REFERENCES public.takeoff_boq_templates (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'storage_files'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_boq_templates_source_storage_fk'
  ) THEN
    ALTER TABLE public.takeoff_boq_templates
      ADD CONSTRAINT takeoff_boq_templates_source_storage_fk
      FOREIGN KEY (source_storage_file_id, organization_id)
      REFERENCES public.storage_files (id, organization_id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app.takeoff_boq_templates_parent_office()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  parent_office uuid;
BEGIN
  IF NEW.parent_template_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT office_id INTO parent_office
  FROM public.takeoff_boq_templates
  WHERE id = NEW.parent_template_id AND organization_id = NEW.organization_id;
  IF parent_office IS NULL THEN
    RAISE EXCEPTION 'parent template must belong to the same organization'
      USING ERRCODE = '23503';
  END IF;
  IF parent_office IS DISTINCT FROM NEW.office_id THEN
    RAISE EXCEPTION 'parent template must belong to the same office'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION app.takeoff_boq_templates_parent_office() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_boq_templates_parent_office ON public.takeoff_boq_templates;
CREATE TRIGGER takeoff_boq_templates_parent_office
  BEFORE INSERT OR UPDATE ON public.takeoff_boq_templates
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_boq_templates_parent_office();

CREATE OR REPLACE FUNCTION app.takeoff_boq_templates_immutable_version()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'takeoff_boq_templates must be archived, not deleted'
      USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.organization_id, NEW.office_id, NEW.name, NEW.version, NEW.chapters,
      NEW.measurement_rules, NEW.source_xlsx_sha256, NEW.source_storage_file_id,
      NEW.parent_template_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organization_id, OLD.office_id, OLD.name, OLD.version, OLD.chapters,
      OLD.measurement_rules, OLD.source_xlsx_sha256, OLD.source_storage_file_id,
      OLD.parent_template_id, OLD.created_at) THEN
    RAISE EXCEPTION 'takeoff_boq_templates version payload is immutable; insert a new version'
      USING ERRCODE = '42501';
  END IF;
  -- archived_at / updated_at stay writable. created_by may only fall to NULL (profile delete).
  IF NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     AND NOT (NEW.created_by_user_id IS NULL AND OLD.created_by_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'takeoff_boq_templates version payload is immutable; insert a new version'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION app.takeoff_boq_templates_immutable_version() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_boq_templates_immutable_version ON public.takeoff_boq_templates;
CREATE TRIGGER takeoff_boq_templates_immutable_version
  BEFORE UPDATE OR DELETE ON public.takeoff_boq_templates
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_boq_templates_immutable_version();

ALTER TABLE public.takeoff_boq_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.takeoff_boq_templates FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS takeoff_boq_templates_select ON public.takeoff_boq_templates;
CREATE POLICY takeoff_boq_templates_select ON public.takeoff_boq_templates
  FOR SELECT TO authenticated
  USING (app.is_org_member(organization_id) AND app.has_org_permission(organization_id, 'takeoff.view'));

DROP POLICY IF EXISTS takeoff_boq_templates_insert ON public.takeoff_boq_templates;
CREATE POLICY takeoff_boq_templates_insert ON public.takeoff_boq_templates
  FOR INSERT TO authenticated
  WITH CHECK (app.is_org_member(organization_id) AND app.has_org_permission(organization_id, 'takeoff.manage'));

DROP POLICY IF EXISTS takeoff_boq_templates_update ON public.takeoff_boq_templates;
CREATE POLICY takeoff_boq_templates_update ON public.takeoff_boq_templates
  FOR UPDATE TO authenticated
  USING (app.is_org_member(organization_id) AND app.has_org_permission(organization_id, 'takeoff.manage'))
  WITH CHECK (app.is_org_member(organization_id) AND app.has_org_permission(organization_id, 'takeoff.manage'));

DROP POLICY IF EXISTS takeoff_boq_templates_write ON public.takeoff_boq_templates;

DROP POLICY IF EXISTS takeoff_boq_templates_service ON public.takeoff_boq_templates;
CREATE POLICY takeoff_boq_templates_service ON public.takeoff_boq_templates
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE ON public.takeoff_boq_templates TO authenticated;
GRANT ALL ON public.takeoff_boq_templates TO service_role;

--------------------------------------------------------------------------------
-- Approval restore snapshots (plan chapter 5). Fingerprint is not a restore source.
-- Already present (0205): boq_json, detections_hash, file_versions_json, rule_set_version.
--------------------------------------------------------------------------------

ALTER TABLE public.takeoff_approvals
  ADD COLUMN IF NOT EXISTS library_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS catalog_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS template_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS rule_set_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS engine_versions jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS approval_edits_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS detections_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS linear_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS contract_version integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS library_version_fingerprint text,
  ADD COLUMN IF NOT EXISTS restore_complete boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION app.takeoff_approvals_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF NEW.restore_complete THEN
    -- lines must be an array. '{}' and '{"lines":{}}' are not a restorable BOQ.
    -- An empty lines array is valid (approved BOQ with zero lines).
    IF jsonb_typeof(NEW.boq_json) IS DISTINCT FROM 'object'
       OR jsonb_typeof(NEW.boq_json->'lines') IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.library_snapshot) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.catalog_snapshot) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.detections_snapshot) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.approval_edits_json) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.linear_snapshot) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.rule_set_snapshot) IS DISTINCT FROM 'object'
       OR jsonb_typeof(NEW.engine_versions) IS DISTINCT FROM 'object'
       OR jsonb_typeof(NEW.template_snapshot) IS DISTINCT FROM 'object'
       OR jsonb_typeof(NEW.file_versions_json) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'restore_complete approval requires populated snapshot columns'
        USING ERRCODE = '23514';
    END IF;

    -- Keys freezeApprovedBoq reads via boqLineSchema. Optional fields
    -- (originalLabel, identitySource, symbolCount, excluded) are not required.
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.boq_json->'lines') AS line
      WHERE jsonb_typeof(line) IS DISTINCT FROM 'object'
         OR NOT (
           line ? 'key' AND line ? 'typeKey' AND line ? 'label' AND line ? 'category'
           AND line ? 'lineKind' AND line ? 'unit' AND line ? 'quantity'
           AND line ? 'floor' AND line ? 'areaId' AND line ? 'ruleId'
           AND line ? 'detectionIds' AND line ? 'breakdown' AND line ? 'verified'
         )
         OR jsonb_typeof(line->'key') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'label') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'category') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'lineKind') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'unit') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'quantity') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'verified') IS DISTINCT FROM 'boolean'
         OR jsonb_typeof(line->'typeKey') NOT IN ('string', 'null')
         OR jsonb_typeof(line->'floor') NOT IN ('string', 'null')
         OR jsonb_typeof(line->'areaId') NOT IN ('string', 'null')
         OR jsonb_typeof(line->'ruleId') NOT IN ('string', 'null')
         OR jsonb_typeof(line->'detectionIds') IS DISTINCT FROM 'array'
         OR jsonb_typeof(line->'breakdown') IS DISTINCT FROM 'object'
         OR jsonb_typeof(line->'breakdown'->'high') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'medium') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'low') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'unclassified') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'userAdded') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'userConfirmed') IS DISTINCT FROM 'number'
    ) THEN
      RAISE EXCEPTION 'restore_complete approval line is missing keys required to restore the BOQ'
        USING ERRCODE = '23514';
    END IF;

    -- approveAnalysisUseCase stores block detections whose id appears on a BOQ line.
    -- Length lines cite linear run ids and are checked against linear_snapshot below,
    -- so a length-only BOQ may keep detections_snapshot empty.
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.boq_json->'lines') AS line
      CROSS JOIN LATERAL jsonb_array_elements_text(line->'detectionIds') AS det(detection_id)
      WHERE COALESCE(line->>'lineKind', '') IS DISTINCT FROM 'length'
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(NEW.detections_snapshot) AS snap
          WHERE snap->>'id' = det.detection_id
        )
    ) THEN
      RAISE EXCEPTION 'restore_complete approval detections_snapshot is missing a BOQ detection id'
        USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.boq_json->'lines') AS line
      CROSS JOIN LATERAL jsonb_array_elements_text(line->'detectionIds') AS det(detection_id)
      WHERE line->>'lineKind' = 'length'
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(NEW.linear_snapshot) AS snap
          WHERE snap->>'id' = det.detection_id
        )
    ) THEN
      RAISE EXCEPTION 'restore_complete approval linear_snapshot is missing a BOQ length id'
        USING ERRCODE = '23514';
    END IF;

    -- Rule-set identity actually used (approveAnalysisUseCase stores view.ruleSet).
    -- Empty {} is not enough. Compare text forms so a non-numeric version cannot cast-crash.
    IF COALESCE(NEW.rule_set_snapshot->>'id', '') = ''
       OR NEW.rule_set_snapshot->>'version' IS NULL
       OR NEW.rule_set_snapshot->>'version' IS DISTINCT FROM NEW.rule_set_version::text THEN
      RAISE EXCEPTION 'restore_complete approval rule_set_snapshot must include the used rule-set id and version'
        USING ERRCODE = '23514';
    END IF;

    -- {} means no office template was applied, even when BOQ lines exist.
    -- A present chapters value must be an array. A present id must be non-empty text.
    -- Any other non-empty object is not a used template version.
    IF NEW.template_snapshot <> '{}'::jsonb THEN
      IF NEW.template_snapshot ? 'chapters'
         AND jsonb_typeof(NEW.template_snapshot->'chapters') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'restore_complete approval template_snapshot chapters must be a restorable array'
          USING ERRCODE = '23514';
      END IF;
      IF NEW.template_snapshot ? 'id'
         AND (
           jsonb_typeof(NEW.template_snapshot->'id') IS DISTINCT FROM 'string'
           OR btrim(NEW.template_snapshot->>'id') = ''
         ) THEN
        RAISE EXCEPTION 'restore_complete approval template_snapshot id is not restorable'
          USING ERRCODE = '23514';
      END IF;
      IF NOT (
           NEW.template_snapshot ? 'chapters'
           AND jsonb_typeof(NEW.template_snapshot->'chapters') = 'array'
         )
         AND NOT (
           NEW.template_snapshot ? 'id'
           AND jsonb_typeof(NEW.template_snapshot->'id') = 'string'
           AND btrim(NEW.template_snapshot->>'id') <> ''
         ) THEN
        RAISE EXCEPTION 'restore_complete approval template_snapshot must be empty when no office template was used'
          USING ERRCODE = '23514';
      END IF;
    END IF;

    -- Catalog types that were used on the BOQ. Unclassified (null typeKey) needs no catalog row.
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.boq_json->'lines') AS line
      WHERE jsonb_typeof(line->'typeKey') = 'string'
        AND COALESCE(line->>'typeKey', '') <> ''
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(NEW.catalog_snapshot) AS cat
          WHERE cat->>'key' = line->>'typeKey'
        )
    ) THEN
      RAISE EXCEPTION 'restore_complete approval catalog_snapshot is missing a used typeKey'
        USING ERRCODE = '23514';
    END IF;

    -- A detection classified by the library, or one that carries geometryHash,
    -- needs a library_snapshot element with that hash or id. If neither marker
    -- is present, an empty library_snapshot is still allowed.
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.detections_snapshot) AS det
      WHERE (
          det->>'classifiedBy' = 'library'
          OR NULLIF(btrim(det->>'geometryHash'), '') IS NOT NULL
        )
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(NEW.library_snapshot) AS lib
          WHERE (
              NULLIF(btrim(det->>'geometryHash'), '') IS NOT NULL
              AND lib->>'geometryHash' = det->>'geometryHash'
            )
            OR (
              NULLIF(btrim(lib->>'id'), '') IS NOT NULL
              AND lib->>'id' = COALESCE(NULLIF(btrim(det->>'libraryEntryId'), ''), NULLIF(btrim(det->>'id'), ''))
            )
        )
    ) THEN
      RAISE EXCEPTION 'restore_complete approval library_snapshot is missing the library row used by a detection'
        USING ERRCODE = '23514';
    END IF;

    IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.library_snapshot) AS lib)
       AND COALESCE(NEW.library_version_fingerprint, '') = '' THEN
      RAISE EXCEPTION 'restore_complete approval library_version_fingerprint must identify the used library snapshot'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION app.takeoff_approvals_insert_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_approvals_insert_guard ON public.takeoff_approvals;
CREATE TRIGGER takeoff_approvals_insert_guard
  BEFORE INSERT ON public.takeoff_approvals
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_approvals_insert_guard();

CREATE OR REPLACE FUNCTION app.takeoff_approvals_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.takeoff_analyses AS analysis
      WHERE analysis.id = OLD.analysis_id
        AND analysis.organization_id = OLD.organization_id
    ) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'takeoff_approvals rows are immutable' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.organization_id, NEW.project_id, NEW.analysis_id, NEW.boq_json, NEW.detections_hash,
      NEW.file_versions_json, NEW.rule_set_version, NEW.approved_at, NEW.created_at,
      NEW.library_snapshot, NEW.catalog_snapshot, NEW.template_snapshot, NEW.rule_set_snapshot,
      NEW.engine_versions, NEW.approval_edits_json, NEW.detections_snapshot, NEW.linear_snapshot,
      NEW.contract_version, NEW.library_version_fingerprint, NEW.restore_complete)
     IS DISTINCT FROM
     (OLD.id, OLD.organization_id, OLD.project_id, OLD.analysis_id, OLD.boq_json, OLD.detections_hash,
      OLD.file_versions_json, OLD.rule_set_version, OLD.approved_at, OLD.created_at,
      OLD.library_snapshot, OLD.catalog_snapshot, OLD.template_snapshot, OLD.rule_set_snapshot,
      OLD.engine_versions, OLD.approval_edits_json, OLD.detections_snapshot, OLD.linear_snapshot,
      OLD.contract_version, OLD.library_version_fingerprint, OLD.restore_complete) THEN
    RAISE EXCEPTION 'takeoff_approvals: snapshot columns are immutable' USING ERRCODE = '42501';
  END IF;
  -- profiles.approved_by FK is ON DELETE SET NULL. Reassigning the approver is still blocked.
  IF NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id
     AND NOT (NEW.approved_by_user_id IS NULL AND OLD.approved_by_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'takeoff_approvals: snapshot columns are immutable' USING ERRCODE = '42501';
  END IF;
  IF OLD.reopened_at IS NOT NULL AND NEW.reopened_at IS DISTINCT FROM OLD.reopened_at THEN
    RAISE EXCEPTION 'takeoff_approvals: reopen timestamp is final' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION app.takeoff_approvals_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_approvals_guard ON public.takeoff_approvals;
CREATE TRIGGER takeoff_approvals_guard
  BEFORE UPDATE OR DELETE ON public.takeoff_approvals
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_approvals_guard();
