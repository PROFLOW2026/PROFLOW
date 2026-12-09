-- 0224_panel_designer.sql
-- PREPARED ONLY. Do not apply to Production or any shared database without
-- a separate explicit Owner approval after this file has been reviewed.
-- Not listed in drizzle/migrations/meta/_journal.json, so db:migrate will not run it.
--
-- SCHEMA MUTATION: panel_designer_boards. RLS forced. Policies require
--   organization membership and tools.panel_designer.
-- DATA MUTATION: one permission catalog row and an owner-role grant.
--   No manager, worker, employee, or contractor grant. No existing business rows.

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

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.panel_designer_boards TO authenticated;
GRANT ALL ON TABLE public.panel_designer_boards TO service_role;
