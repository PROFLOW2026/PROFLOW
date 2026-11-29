-- 0218_takeoff_design_offices.sql
-- PREPARED ONLY. Do not apply to Production or any shared database without separate Owner approval.
--
-- SCHEMA:
--   takeoff_design_offices with PRIMARY KEY (id) and UNIQUE (organization_id, id)
--   for composite FKs. UNIQUE (organization_id, slug). One default office per org.
--   unknown offices may exist for history but cannot be the active default and cannot be verified.
--   office_id added nullable on takeoff_analyses and takeoff_planner_symbol_library.
--   Composite FK (organization_id, office_id) -> takeoff_design_offices (organization_id, id)
--   uses ON DELETE RESTRICT (not SET NULL): organization_id is NOT NULL, so a composite
--   ON DELETE SET NULL would attempt to null organization_id and fail.
--   Library identity + provenance + verification evidence columns.
--   New PARTIAL unique on active rows.
--   LEGACY unique takeoff_planner_symbol_library_uq is KEPT. Do not drop it in this file.
--   Writes must still collide on (organization_id, planner_key, signature_kind, signature)
--   until the future cutover file 0221_takeoff_library_unique_cutover.sql is armed AND
--   deployed app+worker versions no longer depend on that unique.
-- DATA MUTATION:
--   Backfill one office per existing (organization_id, planner_key), including unknown.
--   is_default is set only when the org has exactly one non-unknown office.
--   Multiple named offices → no automatic default (no arbitrary pick).
--   unknown is never is_default.
--   Map analyses.office_id and library.office_id by slug = planner_key where still NULL.
--   Copy geometry_hash from template JSON when present.
--   New verification_status column defaults to unverified. This file does NOT rewrite
--   verification_status on re-run (idempotent; proposed/verified statuses are preserved).
--   A verified row is stripped when planner_key changes, when column identity changes,
--   or when template JSON identity (geometryHash, typeKey, attrFingerprint, dynamicState,
--   attrTags) changes or contradicts those columns. Display fields (label, colorHex,
--   maskB64, size) do not strip verification. Absent template keys are not a contradiction.
--   learned_from_kind defaults to 'backfill' for historical rows.
-- RLS: same org-member + takeoff.view / takeoff.library.manage pattern as 0205.
-- NO drop of 0205–0217 objects.

CREATE TABLE IF NOT EXISTS public.takeoff_design_offices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  name text NOT NULL,
  slug text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS takeoff_design_offices_org_id_uq
  ON public.takeoff_design_offices (organization_id, id);

CREATE UNIQUE INDEX IF NOT EXISTS takeoff_design_offices_org_slug_uq
  ON public.takeoff_design_offices (organization_id, slug);

CREATE UNIQUE INDEX IF NOT EXISTS takeoff_design_offices_org_default_uq
  ON public.takeoff_design_offices (organization_id)
  WHERE is_default = true;

CREATE OR REPLACE FUNCTION app.takeoff_design_office_default_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF NEW.is_default AND NEW.slug = 'unknown' THEN
    RAISE EXCEPTION 'unknown office cannot be the active default'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION app.takeoff_design_office_default_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_design_office_default_guard ON public.takeoff_design_offices;
CREATE TRIGGER takeoff_design_office_default_guard
  BEFORE INSERT OR UPDATE ON public.takeoff_design_offices
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_design_office_default_guard();

ALTER TABLE public.takeoff_analyses
  ADD COLUMN IF NOT EXISTS office_id uuid;

ALTER TABLE public.takeoff_planner_symbol_library
  ADD COLUMN IF NOT EXISTS office_id uuid,
  ADD COLUMN IF NOT EXISTS geometry_hash text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS attr_fingerprint text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS dynamic_state text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS attr_presence text NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS dynamic_presence text NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS retired_at timestamptz,
  ADD COLUMN IF NOT EXISTS verified_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS learned_from_kind text NOT NULL DEFAULT 'backfill',
  ADD COLUMN IF NOT EXISTS learned_from_analysis_id uuid,
  ADD COLUMN IF NOT EXISTS learned_from_job_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS takeoff_planner_symbol_library_org_id_uq
  ON public.takeoff_planner_symbol_library (organization_id, id);

CREATE UNIQUE INDEX IF NOT EXISTS takeoff_analyses_org_id_uq
  ON public.takeoff_analyses (organization_id, id);

CREATE UNIQUE INDEX IF NOT EXISTS takeoff_jobs_org_id_uq
  ON public.takeoff_jobs (organization_id, id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_planner_verification_known'
  ) THEN
    ALTER TABLE public.takeoff_planner_symbol_library
      ADD CONSTRAINT takeoff_planner_verification_known
      CHECK (verification_status IN ('unverified', 'proposed', 'verified'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_planner_attr_presence_known'
  ) THEN
    ALTER TABLE public.takeoff_planner_symbol_library
      ADD CONSTRAINT takeoff_planner_attr_presence_known
      CHECK (attr_presence IN ('not_applicable', 'absent', 'unreadable', 'present'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_planner_dynamic_presence_known'
  ) THEN
    ALTER TABLE public.takeoff_planner_symbol_library
      ADD CONSTRAINT takeoff_planner_dynamic_presence_known
      CHECK (dynamic_presence IN ('not_applicable', 'absent', 'unreadable', 'present'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_planner_learned_from_kind_known'
  ) THEN
    ALTER TABLE public.takeoff_planner_symbol_library
      ADD CONSTRAINT takeoff_planner_learned_from_kind_known
      CHECK (learned_from_kind IN ('analysis', 'library_import', 'manual', 'backfill'));
  END IF;
END $$;

ALTER TABLE public.takeoff_planner_symbol_library
  DROP CONSTRAINT IF EXISTS takeoff_planner_verified_evidence;
ALTER TABLE public.takeoff_planner_symbol_library
  ADD CONSTRAINT takeoff_planner_verified_evidence
  CHECK (
    verification_status <> 'verified'
    OR (
      char_length(geometry_hash) >= 8
      AND office_id IS NOT NULL
      AND verified_at IS NOT NULL
      AND attr_presence IN ('not_applicable', 'absent', 'present')
      AND dynamic_presence IN ('not_applicable', 'absent', 'present')
      AND learned_from_kind IN ('analysis', 'library_import', 'manual')
      AND (attr_presence <> 'present' OR char_length(btrim(attr_fingerprint)) > 0)
      AND (dynamic_presence <> 'present' OR char_length(btrim(dynamic_state)) > 0)
      AND (learned_from_kind <> 'analysis' OR learned_from_analysis_id IS NOT NULL)
      AND (learned_from_kind <> 'library_import' OR learned_from_analysis_id IS NOT NULL OR learned_from_job_id IS NOT NULL)
    )
  );

-- Nullable provenance columns: SET NULL on analysis/job delete so existing
-- analysis deletion keeps working. Org isolation is enforced in the trigger
-- (composite SET NULL would also null organization_id, which is NOT NULL).
ALTER TABLE public.takeoff_planner_symbol_library
  DROP CONSTRAINT IF EXISTS takeoff_planner_learned_from_analysis_fk;
ALTER TABLE public.takeoff_planner_symbol_library
  ADD CONSTRAINT takeoff_planner_learned_from_analysis_fk
  FOREIGN KEY (learned_from_analysis_id)
  REFERENCES public.takeoff_analyses (id)
  ON DELETE SET NULL;

ALTER TABLE public.takeoff_planner_symbol_library
  DROP CONSTRAINT IF EXISTS takeoff_planner_learned_from_job_fk;
ALTER TABLE public.takeoff_planner_symbol_library
  ADD CONSTRAINT takeoff_planner_learned_from_job_fk
  FOREIGN KEY (learned_from_job_id)
  REFERENCES public.takeoff_jobs (id)
  ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION app.takeoff_library_verify_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  source_org uuid;
  new_geom text;
  old_geom text;
  new_type text;
  old_type text;
  new_attr text;
  old_attr text;
  new_dyn text;
  old_dyn text;
  template_contradicts boolean;
BEGIN
  -- Camel keys are what the app writes (template->>'geometryHash'). Snake keys are accepted
  -- so a legacy payload cannot keep a verified row while disagreeing with the columns.
  new_geom := NULLIF(btrim(COALESCE(NEW.template->>'geometryHash', NEW.template->>'geometry_hash')), '');
  new_type := NULLIF(btrim(COALESCE(NEW.template->>'typeKey', NEW.template->>'type_key')), '');
  new_attr := NULLIF(btrim(COALESCE(NEW.template->>'attrFingerprint', NEW.template->>'attr_fingerprint')), '');
  new_dyn := NULLIF(btrim(COALESCE(NEW.template->>'dynamicState', NEW.template->>'dynamic_state')), '');
  template_contradicts :=
    (new_geom IS NOT NULL AND new_geom IS DISTINCT FROM NULLIF(btrim(NEW.geometry_hash), ''))
    OR (new_type IS NOT NULL AND new_type IS DISTINCT FROM NULLIF(btrim(NEW.type_key), ''))
    OR (new_attr IS NOT NULL AND new_attr IS DISTINCT FROM NULLIF(btrim(NEW.attr_fingerprint), ''))
    OR (new_dyn IS NOT NULL AND new_dyn IS DISTINCT FROM NULLIF(btrim(NEW.dynamic_state), ''));

  IF TG_OP = 'UPDATE' AND OLD.verification_status = 'verified' THEN
    old_geom := NULLIF(btrim(COALESCE(OLD.template->>'geometryHash', OLD.template->>'geometry_hash')), '');
    old_type := NULLIF(btrim(COALESCE(OLD.template->>'typeKey', OLD.template->>'type_key')), '');
    old_attr := NULLIF(btrim(COALESCE(OLD.template->>'attrFingerprint', OLD.template->>'attr_fingerprint')), '');
    old_dyn := NULLIF(btrim(COALESCE(OLD.template->>'dynamicState', OLD.template->>'dynamic_state')), '');
    IF (
         NEW.signature_kind, NEW.signature, NEW.geometry_hash, NEW.attr_fingerprint,
         NEW.dynamic_state, NEW.type_key, NEW.attr_presence, NEW.dynamic_presence,
         NEW.office_id, NEW.planner_key
       ) IS DISTINCT FROM (
         OLD.signature_kind, OLD.signature, OLD.geometry_hash, OLD.attr_fingerprint,
         OLD.dynamic_state, OLD.type_key, OLD.attr_presence, OLD.dynamic_presence,
         OLD.office_id, OLD.planner_key
       )
       OR new_geom IS DISTINCT FROM old_geom
       OR new_type IS DISTINCT FROM old_type
       OR new_attr IS DISTINCT FROM old_attr
       OR new_dyn IS DISTINCT FROM old_dyn
       OR (NEW.template->'attrTags') IS DISTINCT FROM (OLD.template->'attrTags')
       OR (NEW.template->'attributes') IS DISTINCT FROM (OLD.template->'attributes')
       OR template_contradicts THEN
      NEW.verification_status := 'unverified';
      NEW.verified_by_user_id := NULL;
      NEW.verified_at := NULL;
    END IF;
  END IF;

  -- A row cannot become or stay verified while template identity disagrees with the columns.
  IF NEW.verification_status = 'verified' AND template_contradicts THEN
    NEW.verification_status := 'unverified';
    NEW.verified_by_user_id := NULL;
    NEW.verified_at := NULL;
  END IF;

  IF NEW.learned_from_analysis_id IS NOT NULL THEN
    SELECT organization_id INTO source_org
    FROM public.takeoff_analyses WHERE id = NEW.learned_from_analysis_id;
    IF source_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'learned_from_analysis_id must belong to the same organization'
        USING ERRCODE = '23503';
    END IF;
  END IF;
  IF NEW.learned_from_job_id IS NOT NULL THEN
    SELECT organization_id INTO source_org
    FROM public.takeoff_jobs WHERE id = NEW.learned_from_job_id;
    IF source_org IS DISTINCT FROM NEW.organization_id THEN
      RAISE EXCEPTION 'learned_from_job_id must belong to the same organization'
        USING ERRCODE = '23503';
    END IF;
  END IF;

  IF NEW.verification_status = 'verified' THEN
    IF TG_OP = 'INSERT' OR OLD.verification_status IS DISTINCT FROM 'verified' THEN
      IF NEW.verified_by_user_id IS NULL OR NEW.verified_at IS NULL THEN
        RAISE EXCEPTION 'verified library row requires verifier and timestamp'
          USING ERRCODE = '23514';
      END IF;
    END IF;
    IF NEW.office_id IS NULL THEN
      RAISE EXCEPTION 'verified library row requires office_id' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.takeoff_design_offices AS office
      WHERE office.id = NEW.office_id
        AND office.organization_id = NEW.organization_id
        AND office.slug = 'unknown'
    ) THEN
      RAISE EXCEPTION 'cannot verify a library row for the unknown office'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION app.takeoff_library_verify_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_library_verify_guard ON public.takeoff_planner_symbol_library;
CREATE TRIGGER takeoff_library_verify_guard
  BEFORE INSERT OR UPDATE ON public.takeoff_planner_symbol_library
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_library_verify_guard();

-- Keep verification history if the source analysis/job is deleted: detach
-- provenance and rewrite kind so verified CHECK still holds (SET NULL alone
-- would leave learned_from_kind='analysis' with a null source).
CREATE OR REPLACE FUNCTION app.takeoff_library_detach_learned_from()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_TABLE_NAME = 'takeoff_analyses' THEN
    UPDATE public.takeoff_planner_symbol_library
    SET learned_from_analysis_id = NULL,
        learned_from_kind = CASE
          WHEN learned_from_kind = 'analysis' THEN 'manual'
          ELSE learned_from_kind
        END,
        updated_at = now()
    WHERE learned_from_analysis_id = OLD.id;
  ELSIF TG_TABLE_NAME = 'takeoff_jobs' THEN
    UPDATE public.takeoff_planner_symbol_library
    SET learned_from_job_id = NULL,
        learned_from_kind = CASE
          WHEN learned_from_kind = 'library_import'
               AND learned_from_analysis_id IS NULL THEN 'manual'
          ELSE learned_from_kind
        END,
        updated_at = now()
    WHERE learned_from_job_id = OLD.id;
  END IF;
  RETURN OLD;
END
$fn$;

REVOKE ALL ON FUNCTION app.takeoff_library_detach_learned_from() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_library_detach_learned_from_analysis ON public.takeoff_analyses;
CREATE TRIGGER takeoff_library_detach_learned_from_analysis
  BEFORE DELETE ON public.takeoff_analyses
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_library_detach_learned_from();

DROP TRIGGER IF EXISTS takeoff_library_detach_learned_from_job ON public.takeoff_jobs;
CREATE TRIGGER takeoff_library_detach_learned_from_job
  BEFORE DELETE ON public.takeoff_jobs
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_library_detach_learned_from();

INSERT INTO public.takeoff_design_offices (organization_id, name, slug, is_default)
SELECT
  src.organization_id,
  src.planner_key,
  src.planner_key,
  CASE
    WHEN src.planner_key = 'unknown' THEN false
    WHEN EXISTS (
      SELECT 1 FROM public.takeoff_design_offices existing
      WHERE existing.organization_id = src.organization_id AND existing.is_default = true
    ) THEN false
    WHEN office_counts.non_unknown_count = 1 THEN true
    ELSE false
  END
FROM (
  SELECT DISTINCT organization_id, planner_key
  FROM public.takeoff_analyses
  UNION
  SELECT DISTINCT organization_id, planner_key
  FROM public.takeoff_planner_symbol_library
) src
INNER JOIN LATERAL (
  SELECT COUNT(*) FILTER (WHERE x.planner_key IS DISTINCT FROM 'unknown') AS non_unknown_count
  FROM (
    SELECT DISTINCT a.planner_key
    FROM public.takeoff_analyses a
    WHERE a.organization_id = src.organization_id
    UNION
    SELECT DISTINCT l.planner_key
    FROM public.takeoff_planner_symbol_library l
    WHERE l.organization_id = src.organization_id
  ) x
) office_counts ON true
ON CONFLICT (organization_id, slug) DO NOTHING;

UPDATE public.takeoff_analyses a
SET office_id = o.id
FROM public.takeoff_design_offices o
WHERE a.office_id IS NULL
  AND o.organization_id = a.organization_id
  AND o.slug = a.planner_key;

UPDATE public.takeoff_planner_symbol_library l
SET office_id = o.id
FROM public.takeoff_design_offices o
WHERE l.office_id IS NULL
  AND o.organization_id = l.organization_id
  AND o.slug = l.planner_key;

UPDATE public.takeoff_planner_symbol_library
SET geometry_hash = COALESCE(template->>'geometryHash', '')
WHERE coalesce(geometry_hash, '') = ''
  AND template ? 'geometryHash';

-- Intentionally no UPDATE of verification_status. ADD COLUMN default is unverified.
-- Re-applying this file must not reset proposed/verified rows.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_analyses_office_fk'
  ) THEN
    ALTER TABLE public.takeoff_analyses
      ADD CONSTRAINT takeoff_analyses_office_fk
      FOREIGN KEY (organization_id, office_id)
      REFERENCES public.takeoff_design_offices (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_planner_symbol_library_office_fk'
  ) THEN
    ALTER TABLE public.takeoff_planner_symbol_library
      ADD CONSTRAINT takeoff_planner_symbol_library_office_fk
      FOREIGN KEY (organization_id, office_id)
      REFERENCES public.takeoff_design_offices (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS takeoff_planner_symbol_library_active_identity_uq
  ON public.takeoff_planner_symbol_library (
    organization_id,
    office_id,
    signature_kind,
    signature,
    geometry_hash,
    attr_fingerprint,
    dynamic_state,
    type_key
  )
  WHERE retired_at IS NULL AND office_id IS NOT NULL;

-- Legacy unique MUST remain until 0221 cutover is armed:
-- takeoff_planner_symbol_library_uq (organization_id, planner_key, signature_kind, signature)

CREATE INDEX IF NOT EXISTS takeoff_analyses_office_idx
  ON public.takeoff_analyses (organization_id, office_id);

CREATE INDEX IF NOT EXISTS takeoff_planner_symbol_library_office_idx
  ON public.takeoff_planner_symbol_library (organization_id, office_id);

CREATE INDEX IF NOT EXISTS takeoff_planner_symbol_library_verified_by_idx
  ON public.takeoff_planner_symbol_library (organization_id, verified_by_user_id)
  WHERE verified_by_user_id IS NOT NULL;

ALTER TABLE public.takeoff_design_offices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.takeoff_design_offices FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS takeoff_design_offices_select ON public.takeoff_design_offices;
CREATE POLICY takeoff_design_offices_select ON public.takeoff_design_offices
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.view')
  );

DROP POLICY IF EXISTS takeoff_design_offices_insert ON public.takeoff_design_offices;
CREATE POLICY takeoff_design_offices_insert ON public.takeoff_design_offices
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  );

DROP POLICY IF EXISTS takeoff_design_offices_update ON public.takeoff_design_offices;
CREATE POLICY takeoff_design_offices_update ON public.takeoff_design_offices
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  );

DROP POLICY IF EXISTS takeoff_design_offices_delete ON public.takeoff_design_offices;
CREATE POLICY takeoff_design_offices_delete ON public.takeoff_design_offices
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  );

DROP POLICY IF EXISTS takeoff_design_offices_write ON public.takeoff_design_offices;

DROP POLICY IF EXISTS takeoff_design_offices_service ON public.takeoff_design_offices;
CREATE POLICY takeoff_design_offices_service ON public.takeoff_design_offices
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.takeoff_design_offices TO authenticated;
GRANT ALL ON public.takeoff_design_offices TO service_role;
