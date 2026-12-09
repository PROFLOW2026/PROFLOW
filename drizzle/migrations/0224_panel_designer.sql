-- 0224_panel_designer.sql
-- Owner approved execution on 2026-12-09. Additive only.
-- SCHEMA MUTATION: panel_designer_boards. RLS forced.
-- DATA MUTATION: one permission row and an owner-role grant.
--   No manager, worker, employee, or contractor grant. No existing business rows.
-- Identity: the creator must be the session user. Organization, id and creator
--   cannot change later. updated_at is set by the guard trigger.

INSERT INTO public.permissions (key, category, description) VALUES
  ('tools.panel_designer', 'commercial', 'Design electrical panels for this organization')
ON CONFLICT (key) DO UPDATE SET
  category = EXCLUDED.category,
  description = EXCLUDED.description;

INSERT INTO public.role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, 'tools.panel_designer'
FROM public.roles r
WHERE r.key = 'owner'
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.panel_designer_boards (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
  id text NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  name text NOT NULL,
  schema_version integer NOT NULL,
  document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT panel_designer_boards_pk PRIMARY KEY (organization_id, id),
  CONSTRAINT panel_designer_boards_schema CHECK (schema_version >= 1)
);

ALTER TABLE public.panel_designer_boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.panel_designer_boards FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS panel_designer_boards_select ON public.panel_designer_boards;
DROP POLICY IF EXISTS panel_designer_boards_insert ON public.panel_designer_boards;
DROP POLICY IF EXISTS panel_designer_boards_update ON public.panel_designer_boards;
DROP POLICY IF EXISTS panel_designer_boards_delete ON public.panel_designer_boards;

CREATE POLICY panel_designer_boards_select ON public.panel_designer_boards
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'tools.panel_designer'), false)
  );

CREATE POLICY panel_designer_boards_insert ON public.panel_designer_boards
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'tools.panel_designer'), false)
    AND created_by_user_id = app.current_user_id()
  );

CREATE POLICY panel_designer_boards_update ON public.panel_designer_boards
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'tools.panel_designer'), false)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'tools.panel_designer'), false)
  );

CREATE POLICY panel_designer_boards_delete ON public.panel_designer_boards
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'tools.panel_designer'), false)
  );

CREATE OR REPLACE FUNCTION app.panel_designer_boards_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF app.current_user_id() IS NULL OR NEW.created_by_user_id IS DISTINCT FROM app.current_user_id() THEN
      RAISE EXCEPTION 'panel_designer_creator_mismatch';
    END IF;
    NEW.updated_at = now();
    RETURN NEW;
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'panel_designer_identity_immutable';
  END IF;
  NEW.updated_at = now();
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS panel_designer_boards_guard ON public.panel_designer_boards;
CREATE TRIGGER panel_designer_boards_guard
  BEFORE INSERT OR UPDATE ON public.panel_designer_boards
  FOR EACH ROW EXECUTE FUNCTION app.panel_designer_boards_guard();

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.panel_designer_boards TO authenticated;
GRANT ALL ON TABLE public.panel_designer_boards TO service_role;
