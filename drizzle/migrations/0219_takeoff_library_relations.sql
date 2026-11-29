-- 0219_takeoff_library_relations.sql
-- PREPARED ONLY. Do not apply to Production or any shared database without separate Owner approval.
--
-- PURPOSE: Library aliases, verification history, and per-project overrides with
--          composite org-scoped FKs and per-action RLS policies.
-- SCHEMA MUTATION: three new tables; composite FKs to offices, library, and projects.
-- DATA MUTATION: none (additive).
-- RISK: low additive.
-- LEGACY unique takeoff_planner_symbol_library_uq is NOT dropped here.
-- Cutover lives in 0221_takeoff_library_unique_cutover.sql (not journaled; not applied).
--
-- Isolation: library_entry_id is never id-only. Relations use
--   FOREIGN KEY (organization_id, library_entry_id)
--   REFERENCES takeoff_planner_symbol_library (organization_id, id)
-- so org A cannot point at org B's library row. A trigger further requires
-- office_id on the relation to match the library row's office_id.
--
-- History: ON DELETE RESTRICT on the library entry so archive/retire (retired_at)
-- keeps history. CASCADE would erase the audit trail. Append-only trigger
-- blocks UPDATE and direct DELETE while the organization still exists.
-- Profile delete may SET NULL created_by_user_id; that single-column nulling is
-- the only UPDATE allowed, so the history row itself is kept.
-- Verified project overrides drop verification when a professional field changes
-- (type_key, install_status_default, exclude, signature, signature_kind,
-- geometry_hash, attr_fingerprint, dynamic_state, library_entry_id).
-- No formula/qty columns exist.
-- A non-blank identity on an override linked to a library row must match that row;
-- blank identity is still copied from the library.
--
-- Composite office FKs use ON DELETE RESTRICT, not SET NULL: organization_id is
-- NOT NULL, and PostgreSQL SET NULL on a composite FK would null every column.

CREATE TABLE IF NOT EXISTS public.takeoff_planner_symbol_library_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  office_id uuid NOT NULL,
  library_entry_id uuid NOT NULL,
  action text NOT NULL,
  from_status text,
  to_status text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT takeoff_planner_symbol_library_history_action_known
    CHECK (action IN ('created', 'proposed', 'verified', 'retired', 'updated', 'alias', 'override'))
);

CREATE INDEX IF NOT EXISTS takeoff_planner_symbol_library_history_entry_idx
  ON public.takeoff_planner_symbol_library_history (organization_id, library_entry_id);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_planner_symbol_library_history_entry_fk'
  ) THEN
    ALTER TABLE public.takeoff_planner_symbol_library_history
      ADD CONSTRAINT takeoff_planner_symbol_library_history_entry_fk
      FOREIGN KEY (organization_id, library_entry_id)
      REFERENCES public.takeoff_planner_symbol_library (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_planner_symbol_library_history_office_fk'
  ) THEN
    ALTER TABLE public.takeoff_planner_symbol_library_history
      ADD CONSTRAINT takeoff_planner_symbol_library_history_office_fk
      FOREIGN KEY (organization_id, office_id)
      REFERENCES public.takeoff_design_offices (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app.takeoff_library_history_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- ON DELETE SET NULL from profiles fires an UPDATE of created_by_user_id only.
    IF NEW.created_by_user_id IS NULL
       AND OLD.created_by_user_id IS NOT NULL
       AND (NEW.id, NEW.organization_id, NEW.office_id, NEW.library_entry_id, NEW.action,
            NEW.from_status, NEW.to_status, NEW.payload, NEW.created_at)
           IS NOT DISTINCT FROM
           (OLD.id, OLD.organization_id, OLD.office_id, OLD.library_entry_id, OLD.action,
            OLD.from_status, OLD.to_status, OLD.payload, OLD.created_at) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'takeoff_planner_symbol_library_history is append-only'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.organizations AS org WHERE org.id = OLD.organization_id
    ) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'takeoff_planner_symbol_library_history is append-only'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION app.takeoff_library_history_append_only() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_library_history_append_only ON public.takeoff_planner_symbol_library_history;
CREATE TRIGGER takeoff_library_history_append_only
  BEFORE UPDATE OR DELETE ON public.takeoff_planner_symbol_library_history
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_library_history_append_only();

CREATE TABLE IF NOT EXISTS public.takeoff_planner_symbol_library_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  office_id uuid NOT NULL,
  library_entry_id uuid NOT NULL,
  alias_kind text NOT NULL,
  alias_value text NOT NULL,
  retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT takeoff_planner_symbol_library_aliases_kind_known
    CHECK (alias_kind IN ('block_name', 'legend_text', 'attribute', 'geometry_hash'))
);

DROP INDEX IF EXISTS public.takeoff_planner_symbol_library_aliases_active_uq;
CREATE UNIQUE INDEX IF NOT EXISTS takeoff_planner_symbol_library_aliases_active_uq
  ON public.takeoff_planner_symbol_library_aliases (organization_id, office_id, alias_kind, alias_value)
  WHERE retired_at IS NULL;

CREATE INDEX IF NOT EXISTS takeoff_planner_symbol_library_aliases_entry_idx
  ON public.takeoff_planner_symbol_library_aliases (organization_id, library_entry_id);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_planner_symbol_library_aliases_entry_fk'
  ) THEN
    ALTER TABLE public.takeoff_planner_symbol_library_aliases
      ADD CONSTRAINT takeoff_planner_symbol_library_aliases_entry_fk
      FOREIGN KEY (organization_id, library_entry_id)
      REFERENCES public.takeoff_planner_symbol_library (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_planner_symbol_library_aliases_office_fk'
  ) THEN
    ALTER TABLE public.takeoff_planner_symbol_library_aliases
      ADD CONSTRAINT takeoff_planner_symbol_library_aliases_office_fk
      FOREIGN KEY (organization_id, office_id)
      REFERENCES public.takeoff_design_offices (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.takeoff_project_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  office_id uuid NOT NULL,
  library_entry_id uuid,
  signature_kind text,
  signature text,
  geometry_hash text NOT NULL DEFAULT '',
  attr_fingerprint text NOT NULL DEFAULT '',
  dynamic_state text NOT NULL DEFAULT '',
  type_key text,
  exclude boolean NOT NULL DEFAULT false,
  install_status_default text,
  verification_status text NOT NULL DEFAULT 'proposed',
  verified_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  verified_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT takeoff_project_overrides_verification_known
    CHECK (verification_status IN ('unverified', 'proposed', 'verified')),
  CONSTRAINT takeoff_project_overrides_install_status_known
    CHECK (
      install_status_default IS NULL
      OR install_status_default IN ('new', 'existing', 'demolish', 'unknown')
    )
);

ALTER TABLE public.takeoff_planner_symbol_library_history
  ALTER COLUMN office_id SET NOT NULL;
ALTER TABLE public.takeoff_planner_symbol_library_aliases
  ALTER COLUMN office_id SET NOT NULL;
ALTER TABLE public.takeoff_project_overrides
  ALTER COLUMN office_id SET NOT NULL;
ALTER TABLE public.takeoff_project_overrides
  ADD COLUMN IF NOT EXISTS verified_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

ALTER TABLE public.takeoff_project_overrides
  DROP CONSTRAINT IF EXISTS takeoff_project_overrides_identity;
ALTER TABLE public.takeoff_project_overrides
  ADD CONSTRAINT takeoff_project_overrides_identity
  CHECK (
    library_entry_id IS NOT NULL
    OR (
      signature_kind IS NOT NULL
      AND signature IS NOT NULL
      AND btrim(signature) <> ''
    )
  );

ALTER TABLE public.takeoff_project_overrides
  DROP CONSTRAINT IF EXISTS takeoff_project_overrides_verified_evidence;
ALTER TABLE public.takeoff_project_overrides
  ADD CONSTRAINT takeoff_project_overrides_verified_evidence
  CHECK (
    verification_status <> 'verified'
    OR (
      verified_at IS NOT NULL
      AND (
        library_entry_id IS NOT NULL
        OR (signature IS NOT NULL AND btrim(signature) <> '' AND char_length(geometry_hash) >= 8)
      )
    )
  );

DROP INDEX IF EXISTS public.takeoff_project_overrides_entry_active_uq;
CREATE UNIQUE INDEX IF NOT EXISTS takeoff_project_overrides_entry_active_uq
  ON public.takeoff_project_overrides (organization_id, project_id, office_id, library_entry_id)
  WHERE library_entry_id IS NOT NULL;

DROP INDEX IF EXISTS public.takeoff_project_overrides_signature_active_uq;
CREATE UNIQUE INDEX IF NOT EXISTS takeoff_project_overrides_signature_active_uq
  ON public.takeoff_project_overrides (
    organization_id,
    project_id,
    office_id,
    signature_kind,
    signature,
    geometry_hash,
    attr_fingerprint,
    dynamic_state
  )
  WHERE signature IS NOT NULL AND btrim(signature) <> '';

CREATE INDEX IF NOT EXISTS takeoff_project_overrides_project_idx
  ON public.takeoff_project_overrides (organization_id, project_id);

CREATE INDEX IF NOT EXISTS takeoff_project_overrides_entry_idx
  ON public.takeoff_project_overrides (organization_id, library_entry_id);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_project_overrides_project_fk'
  ) THEN
    ALTER TABLE public.takeoff_project_overrides
      ADD CONSTRAINT takeoff_project_overrides_project_fk
      FOREIGN KEY (project_id, organization_id)
      REFERENCES public.projects (id, organization_id)
      ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_project_overrides_entry_fk'
  ) THEN
    ALTER TABLE public.takeoff_project_overrides
      ADD CONSTRAINT takeoff_project_overrides_entry_fk
      FOREIGN KEY (organization_id, library_entry_id)
      REFERENCES public.takeoff_planner_symbol_library (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'takeoff_project_overrides_office_fk'
  ) THEN
    ALTER TABLE public.takeoff_project_overrides
      ADD CONSTRAINT takeoff_project_overrides_office_fk
      FOREIGN KEY (organization_id, office_id)
      REFERENCES public.takeoff_design_offices (organization_id, id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app.takeoff_library_relation_org_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
DECLARE
  library_org uuid;
  library_office uuid;
  lib_kind text;
  lib_sig text;
  lib_hash text;
  lib_attr text;
  lib_dyn text;
BEGIN
  IF NEW.office_id IS NULL THEN
    RAISE EXCEPTION 'library relation requires office_id' USING ERRCODE = '23502';
  END IF;
  IF TG_TABLE_NAME = 'takeoff_project_overrides' THEN
    -- Strip before the "becoming verified" check so a professional edit cannot
    -- keep verified_by. verified_by_user_id going NULL (profile delete) is not a
    -- professional change and leaves verification_status and verified_at in place.
    IF TG_OP = 'UPDATE' AND OLD.verification_status = 'verified' THEN
      IF NEW.type_key IS DISTINCT FROM OLD.type_key
         OR NEW.install_status_default IS DISTINCT FROM OLD.install_status_default
         OR NEW.signature IS DISTINCT FROM OLD.signature
         OR NEW.signature_kind IS DISTINCT FROM OLD.signature_kind
         OR NEW.geometry_hash IS DISTINCT FROM OLD.geometry_hash
         OR NEW.attr_fingerprint IS DISTINCT FROM OLD.attr_fingerprint
         OR NEW.dynamic_state IS DISTINCT FROM OLD.dynamic_state
         OR NEW.library_entry_id IS DISTINCT FROM OLD.library_entry_id
         OR NEW.exclude IS DISTINCT FROM OLD.exclude THEN
        NEW.verification_status := 'unverified';
        NEW.verified_by_user_id := NULL;
        NEW.verified_at := NULL;
      END IF;
    END IF;
    IF NEW.verification_status = 'verified'
       AND (TG_OP = 'INSERT' OR OLD.verification_status IS DISTINCT FROM 'verified') THEN
      IF NEW.verified_by_user_id IS NULL OR NEW.verified_at IS NULL THEN
        RAISE EXCEPTION 'verified override requires verifier, timestamp, and professional identity'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  IF NEW.library_entry_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT organization_id, office_id, signature_kind, signature, geometry_hash, attr_fingerprint, dynamic_state
    INTO library_org, library_office, lib_kind, lib_sig, lib_hash, lib_attr, lib_dyn
  FROM public.takeoff_planner_symbol_library
  WHERE id = NEW.library_entry_id;
  IF library_org IS NULL THEN
    RAISE EXCEPTION 'library relation target does not exist' USING ERRCODE = '23503';
  END IF;
  IF library_org IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'library relation cannot reference another organization'
      USING ERRCODE = '23503';
  END IF;
  IF library_office IS NULL THEN
    RAISE EXCEPTION 'library relation target has no office_id' USING ERRCODE = '23514';
  END IF;
  IF NEW.office_id IS DISTINCT FROM library_office THEN
    RAISE EXCEPTION 'library relation office_id must match the library entry office'
      USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'takeoff_project_overrides' THEN
    -- Non-blank caller identity must match the linked library row. Blank still copies.
    -- COALESCE alone let a wrong non-empty signature through.
    IF NEW.signature_kind IS NOT NULL AND btrim(NEW.signature_kind) <> ''
       AND NEW.signature_kind IS DISTINCT FROM lib_kind THEN
      RAISE EXCEPTION 'override signature_kind contradicts the linked library entry'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.signature IS NOT NULL AND btrim(NEW.signature) <> ''
       AND NEW.signature IS DISTINCT FROM lib_sig THEN
      RAISE EXCEPTION 'override signature contradicts the linked library entry'
        USING ERRCODE = '23514';
    END IF;
    IF btrim(COALESCE(NEW.geometry_hash, '')) <> ''
       AND NEW.geometry_hash IS DISTINCT FROM lib_hash THEN
      RAISE EXCEPTION 'override geometry_hash contradicts the linked library entry'
        USING ERRCODE = '23514';
    END IF;
    IF btrim(COALESCE(NEW.attr_fingerprint, '')) <> ''
       AND NEW.attr_fingerprint IS DISTINCT FROM lib_attr THEN
      RAISE EXCEPTION 'override attr_fingerprint contradicts the linked library entry'
        USING ERRCODE = '23514';
    END IF;
    IF btrim(COALESCE(NEW.dynamic_state, '')) <> ''
       AND NEW.dynamic_state IS DISTINCT FROM lib_dyn THEN
      RAISE EXCEPTION 'override dynamic_state contradicts the linked library entry'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.signature_kind IS NULL OR btrim(NEW.signature_kind) = '' THEN
      NEW.signature_kind := lib_kind;
    END IF;
    IF NEW.signature IS NULL OR btrim(NEW.signature) = '' THEN
      NEW.signature := lib_sig;
    END IF;
    IF btrim(COALESCE(NEW.geometry_hash, '')) = '' THEN
      NEW.geometry_hash := COALESCE(lib_hash, '');
    END IF;
    IF btrim(COALESCE(NEW.attr_fingerprint, '')) = '' THEN
      NEW.attr_fingerprint := COALESCE(lib_attr, '');
    END IF;
    IF btrim(COALESCE(NEW.dynamic_state, '')) = '' THEN
      NEW.dynamic_state := COALESCE(lib_dyn, '');
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;

CREATE OR REPLACE FUNCTION app.takeoff_library_office_lock()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.office_id IS DISTINCT FROM OLD.office_id THEN
    IF EXISTS (
      SELECT 1 FROM public.takeoff_planner_symbol_library_history h
      WHERE h.library_entry_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM public.takeoff_planner_symbol_library_aliases a
      WHERE a.library_entry_id = OLD.id AND a.retired_at IS NULL
    ) OR EXISTS (
      SELECT 1 FROM public.takeoff_project_overrides o
      WHERE o.library_entry_id = OLD.id
    ) THEN
      RAISE EXCEPTION 'cannot change library office_id while relations exist'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION app.takeoff_library_office_lock() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_library_office_lock ON public.takeoff_planner_symbol_library;
CREATE TRIGGER takeoff_library_office_lock
  BEFORE UPDATE ON public.takeoff_planner_symbol_library
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_library_office_lock();

REVOKE ALL ON FUNCTION app.takeoff_library_relation_org_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS takeoff_library_history_org_guard ON public.takeoff_planner_symbol_library_history;
CREATE TRIGGER takeoff_library_history_org_guard
  BEFORE INSERT OR UPDATE ON public.takeoff_planner_symbol_library_history
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_library_relation_org_guard();

DROP TRIGGER IF EXISTS takeoff_library_aliases_org_guard ON public.takeoff_planner_symbol_library_aliases;
CREATE TRIGGER takeoff_library_aliases_org_guard
  BEFORE INSERT OR UPDATE ON public.takeoff_planner_symbol_library_aliases
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_library_relation_org_guard();

DROP TRIGGER IF EXISTS takeoff_project_overrides_org_guard ON public.takeoff_project_overrides;
CREATE TRIGGER takeoff_project_overrides_org_guard
  BEFORE INSERT OR UPDATE ON public.takeoff_project_overrides
  FOR EACH ROW EXECUTE FUNCTION app.takeoff_library_relation_org_guard();

--------------------------------------------------------------------------------
-- RLS: per-action policies. ENABLE/FORCE alone is not an access model.
--------------------------------------------------------------------------------

ALTER TABLE public.takeoff_planner_symbol_library_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.takeoff_planner_symbol_library_history FORCE ROW LEVEL SECURITY;
ALTER TABLE public.takeoff_planner_symbol_library_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.takeoff_planner_symbol_library_aliases FORCE ROW LEVEL SECURITY;
ALTER TABLE public.takeoff_project_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.takeoff_project_overrides FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS takeoff_library_history_select ON public.takeoff_planner_symbol_library_history;
CREATE POLICY takeoff_library_history_select ON public.takeoff_planner_symbol_library_history
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.view')
  );

DROP POLICY IF EXISTS takeoff_library_history_insert ON public.takeoff_planner_symbol_library_history;
CREATE POLICY takeoff_library_history_insert ON public.takeoff_planner_symbol_library_history
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  );

DROP POLICY IF EXISTS takeoff_library_history_service ON public.takeoff_planner_symbol_library_history;
CREATE POLICY takeoff_library_history_service ON public.takeoff_planner_symbol_library_history
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS takeoff_library_aliases_select ON public.takeoff_planner_symbol_library_aliases;
CREATE POLICY takeoff_library_aliases_select ON public.takeoff_planner_symbol_library_aliases
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.view')
  );

DROP POLICY IF EXISTS takeoff_library_aliases_insert ON public.takeoff_planner_symbol_library_aliases;
CREATE POLICY takeoff_library_aliases_insert ON public.takeoff_planner_symbol_library_aliases
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  );

DROP POLICY IF EXISTS takeoff_library_aliases_update ON public.takeoff_planner_symbol_library_aliases;
CREATE POLICY takeoff_library_aliases_update ON public.takeoff_planner_symbol_library_aliases
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  );

DROP POLICY IF EXISTS takeoff_library_aliases_delete ON public.takeoff_planner_symbol_library_aliases;
CREATE POLICY takeoff_library_aliases_delete ON public.takeoff_planner_symbol_library_aliases
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  );

DROP POLICY IF EXISTS takeoff_library_aliases_service ON public.takeoff_planner_symbol_library_aliases;
CREATE POLICY takeoff_library_aliases_service ON public.takeoff_planner_symbol_library_aliases
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS takeoff_project_overrides_select ON public.takeoff_project_overrides;
CREATE POLICY takeoff_project_overrides_select ON public.takeoff_project_overrides
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.view')
    AND app.has_project_capability(organization_id, project_id, 'project.view')
  );

DROP POLICY IF EXISTS takeoff_project_overrides_insert ON public.takeoff_project_overrides;
CREATE POLICY takeoff_project_overrides_insert ON public.takeoff_project_overrides
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
    AND app.has_project_capability(organization_id, project_id, 'project.view')
  );

DROP POLICY IF EXISTS takeoff_project_overrides_update ON public.takeoff_project_overrides;
CREATE POLICY takeoff_project_overrides_update ON public.takeoff_project_overrides
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
    AND app.has_project_capability(organization_id, project_id, 'project.view')
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
    AND app.has_project_capability(organization_id, project_id, 'project.view')
  );

DROP POLICY IF EXISTS takeoff_project_overrides_delete ON public.takeoff_project_overrides;
CREATE POLICY takeoff_project_overrides_delete ON public.takeoff_project_overrides
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
    AND app.has_project_capability(organization_id, project_id, 'project.view')
  );

DROP POLICY IF EXISTS takeoff_project_overrides_service ON public.takeoff_project_overrides;
CREATE POLICY takeoff_project_overrides_service ON public.takeoff_project_overrides
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, INSERT ON public.takeoff_planner_symbol_library_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.takeoff_planner_symbol_library_aliases TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.takeoff_project_overrides TO authenticated;
GRANT ALL ON public.takeoff_planner_symbol_library_history TO service_role;
GRANT ALL ON public.takeoff_planner_symbol_library_aliases TO service_role;
GRANT ALL ON public.takeoff_project_overrides TO service_role;
