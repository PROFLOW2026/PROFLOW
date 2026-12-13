-- 0225_private_works.sql
-- PREPARED ONLY. Do not execute until the Owner approves this file separately.
-- SCHEMA MUTATION: private work tables, billing source_kind, document owner, RLS.
-- DATA MUTATION: permission rows and grants for owner and finance only.
--   No manager, worker, employee, or contractor grant. No business rows.
--
-- Rollback after a private bill exists is fix-forward: keep the source_kind
-- filter and this RLS. A build that sums every billing_records row will mix
-- private bills into the original client. Do not deploy that build.
-- Old code never sets app.include_private_works, so authenticated reads hide
-- private bills and their payments until this release's writer turns the flag on.

INSERT INTO public.permissions (key, category, description) VALUES
  ('private_works.read', 'billing', 'View private works, their bills and their collections inside a project'),
  ('private_works.manage', 'billing', 'Open private works and record their bills, collections and internal links')
ON CONFLICT (key) DO UPDATE SET
  category = EXCLUDED.category,
  description = EXCLUDED.description;

INSERT INTO public.role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, p.key
FROM public.roles r
CROSS JOIN (VALUES ('private_works.read'), ('private_works.manage')) AS p(key)
WHERE r.key IN ('owner', 'finance')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION app.private_work_billing_visible(
  p_source_kind text,
  p_organization_id uuid,
  p_write boolean
) RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
  SELECT p_source_kind IS DISTINCT FROM 'private_work'
    OR (
      coalesce(current_setting('app.include_private_works', true), '') = 'on'
      AND coalesce(
        app.has_org_permission(
          p_organization_id,
          CASE WHEN p_write THEN 'private_works.manage' ELSE 'private_works.read' END
        ),
        false
      )
    );
$fn$;

REVOKE ALL ON FUNCTION app.private_work_billing_visible(text, uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.private_work_billing_visible(text, uuid, boolean) TO authenticated, service_role;

ALTER TABLE public.billing_records DROP CONSTRAINT IF EXISTS billing_records_source_kind_known;
ALTER TABLE public.billing_records ADD CONSTRAINT billing_records_source_kind_known
  CHECK (source_kind IN (
    'manual', 'boq_progress', 'work_order', 'retention_release', 'billing_plan', 'private_work'
  ));

ALTER TYPE public.document_owner_type ADD VALUE IF NOT EXISTS 'private_work';

CREATE TABLE IF NOT EXISTS public.private_works (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  label text NOT NULL,
  phone text,
  email text,
  location_note text,
  description text,
  notes text,
  status text NOT NULL DEFAULT 'open',
  currency char(3) NOT NULL,
  vat_mode text NOT NULL DEFAULT 'exclusive',
  created_by_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT private_works_label_present CHECK (char_length(btrim(label)) > 0),
  CONSTRAINT private_works_status_known CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
  CONSTRAINT private_works_vat_mode_known CHECK (vat_mode IN ('exclusive', 'inclusive', 'zero'))
);

CREATE UNIQUE INDEX IF NOT EXISTS private_works_id_organization_id_uq
  ON public.private_works (id, organization_id);
CREATE INDEX IF NOT EXISTS private_works_project_idx
  ON public.private_works (organization_id, project_id);

CREATE TABLE IF NOT EXISTS public.private_work_value_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  private_work_id uuid NOT NULL REFERENCES public.private_works(id) ON DELETE CASCADE,
  event_kind text NOT NULL,
  amount_net numeric(18, 6) NOT NULL,
  currency char(3) NOT NULL,
  effective_date date NOT NULL,
  reason text,
  created_by_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT private_work_value_events_kind_known CHECK (event_kind IN ('original', 'adjustment')),
  CONSTRAINT private_work_value_events_nonzero CHECK (amount_net <> 0)
);

CREATE INDEX IF NOT EXISTS private_work_value_events_work_idx
  ON public.private_work_value_events (private_work_id);

CREATE TABLE IF NOT EXISTS public.private_work_labor_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  private_work_id uuid NOT NULL REFERENCES public.private_works(id) ON DELETE CASCADE,
  time_entry_id uuid NOT NULL REFERENCES public.time_entries(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  hours numeric(18, 6) NOT NULL,
  created_by_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT private_work_labor_links_hours_positive CHECK (hours > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS private_work_labor_links_work_entry_uq
  ON public.private_work_labor_links (private_work_id, time_entry_id);
CREATE INDEX IF NOT EXISTS private_work_labor_links_entry_idx
  ON public.private_work_labor_links (time_entry_id);

CREATE TABLE IF NOT EXISTS public.private_work_cost_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  private_work_id uuid NOT NULL REFERENCES public.private_works(id) ON DELETE CASCADE,
  source_kind text NOT NULL,
  source_id uuid NOT NULL,
  amount_net numeric(18, 6) NOT NULL,
  currency char(3) NOT NULL,
  created_by_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT private_work_cost_links_kind_known CHECK (source_kind IN ('expense', 'ap_bill')),
  CONSTRAINT private_work_cost_links_amount_positive CHECK (amount_net > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS private_work_cost_links_work_source_uq
  ON public.private_work_cost_links (private_work_id, source_kind, source_id);
CREATE INDEX IF NOT EXISTS private_work_cost_links_source_idx
  ON public.private_work_cost_links (source_kind, source_id);

-- Caps lock the source row. They do not run when the source itself is saved.
CREATE OR REPLACE FUNCTION app.private_work_labor_link_cap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  entry_hours numeric;
  entry_project uuid;
  entry_status text;
  entry_employee uuid;
  linked numeric;
BEGIN
  SELECT te.hours, te.project_id, te.status, te.employee_id
    INTO entry_hours, entry_project, entry_status, entry_employee
  FROM public.time_entries te
  WHERE te.id = NEW.time_entry_id
    AND te.organization_id = NEW.organization_id
  FOR UPDATE;

  IF entry_hours IS NULL THEN
    RAISE EXCEPTION 'private_work_link_cap time entry missing';
  END IF;
  IF entry_project IS DISTINCT FROM NEW.project_id THEN
    RAISE EXCEPTION 'private_work_link_cap project mismatch';
  END IF;
  IF entry_status IS DISTINCT FROM 'recorded' THEN
    RAISE EXCEPTION 'private_work_link_cap time entry not recorded';
  END IF;
  IF entry_employee IS DISTINCT FROM NEW.employee_id THEN
    RAISE EXCEPTION 'private_work_link_cap employee mismatch';
  END IF;

  SELECT coalesce(sum(l.hours), 0) INTO linked
  FROM public.private_work_labor_links l
  WHERE l.time_entry_id = NEW.time_entry_id
    AND l.organization_id = NEW.organization_id
    AND l.id IS DISTINCT FROM NEW.id;

  IF linked + NEW.hours > entry_hours + 0.0000005 THEN
    RAISE EXCEPTION 'private_work_link_cap hours';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS private_work_labor_link_cap ON public.private_work_labor_links;
CREATE TRIGGER private_work_labor_link_cap
  BEFORE INSERT OR UPDATE ON public.private_work_labor_links
  FOR EACH ROW EXECUTE FUNCTION app.private_work_labor_link_cap();

CREATE OR REPLACE FUNCTION app.private_work_cost_link_cap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  source_net numeric;
  source_project uuid;
  linked numeric;
BEGIN
  IF NEW.source_kind = 'expense' THEN
    SELECT e.net_amount, e.project_id
      INTO source_net, source_project
    FROM public.expenses e
    WHERE e.id = NEW.source_id
      AND e.organization_id = NEW.organization_id
    FOR UPDATE;
  ELSIF NEW.source_kind = 'ap_bill' THEN
    SELECT b.net_amount, b.project_id
      INTO source_net, source_project
    FROM public.ap_bills b
    WHERE b.id = NEW.source_id
      AND b.organization_id = NEW.organization_id
    FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'private_work_link_cap source kind';
  END IF;

  IF source_net IS NULL THEN
    RAISE EXCEPTION 'private_work_link_cap source missing';
  END IF;
  IF source_project IS DISTINCT FROM NEW.project_id THEN
    RAISE EXCEPTION 'private_work_link_cap project mismatch';
  END IF;

  SELECT coalesce(sum(l.amount_net), 0) INTO linked
  FROM public.private_work_cost_links l
  WHERE l.source_kind = NEW.source_kind
    AND l.source_id = NEW.source_id
    AND l.organization_id = NEW.organization_id
    AND l.id IS DISTINCT FROM NEW.id;

  IF linked + NEW.amount_net > source_net + 0.0000005 THEN
    RAISE EXCEPTION 'private_work_link_cap amount';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS private_work_cost_link_cap ON public.private_work_cost_links;
CREATE TRIGGER private_work_cost_link_cap
  BEFORE INSERT OR UPDATE ON public.private_work_cost_links
  FOR EACH ROW EXECUTE FUNCTION app.private_work_cost_link_cap();

REVOKE ALL ON FUNCTION app.private_work_labor_link_cap() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.private_work_cost_link_cap() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.private_work_labor_link_cap() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.private_work_cost_link_cap() TO authenticated, service_role;

ALTER TABLE public.private_works ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_works FORCE ROW LEVEL SECURITY;
ALTER TABLE public.private_work_value_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_work_value_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.private_work_labor_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_work_labor_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.private_work_cost_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_work_cost_links FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS private_works_select ON public.private_works;
CREATE POLICY private_works_select ON public.private_works
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.read'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_works_insert ON public.private_works;
CREATE POLICY private_works_insert ON public.private_works
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_works_update ON public.private_works;
CREATE POLICY private_works_update ON public.private_works
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_works_delete ON public.private_works;
CREATE POLICY private_works_delete ON public.private_works
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_value_events_select ON public.private_work_value_events;
CREATE POLICY private_work_value_events_select ON public.private_work_value_events
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.read'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_value_events_insert ON public.private_work_value_events;
CREATE POLICY private_work_value_events_insert ON public.private_work_value_events
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_value_events_update ON public.private_work_value_events;
CREATE POLICY private_work_value_events_update ON public.private_work_value_events
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_value_events_delete ON public.private_work_value_events;
CREATE POLICY private_work_value_events_delete ON public.private_work_value_events
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_labor_links_select ON public.private_work_labor_links;
CREATE POLICY private_work_labor_links_select ON public.private_work_labor_links
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.read'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_labor_links_insert ON public.private_work_labor_links;
CREATE POLICY private_work_labor_links_insert ON public.private_work_labor_links
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_labor_links_update ON public.private_work_labor_links;
CREATE POLICY private_work_labor_links_update ON public.private_work_labor_links
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_labor_links_delete ON public.private_work_labor_links;
CREATE POLICY private_work_labor_links_delete ON public.private_work_labor_links
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_cost_links_select ON public.private_work_cost_links;
CREATE POLICY private_work_cost_links_select ON public.private_work_cost_links
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.read'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_cost_links_insert ON public.private_work_cost_links;
CREATE POLICY private_work_cost_links_insert ON public.private_work_cost_links
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_cost_links_update ON public.private_work_cost_links;
CREATE POLICY private_work_cost_links_update ON public.private_work_cost_links
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

DROP POLICY IF EXISTS private_work_cost_links_delete ON public.private_work_cost_links;
CREATE POLICY private_work_cost_links_delete ON public.private_work_cost_links
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
    AND app.uwm_can_access_project_context(organization_id, project_id)
  );

GRANT SELECT, INSERT, UPDATE ON TABLE public.private_works TO authenticated;
GRANT SELECT, INSERT ON TABLE public.private_work_value_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.private_work_labor_links TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.private_work_cost_links TO authenticated;
GRANT ALL ON TABLE public.private_works TO service_role;
GRANT ALL ON TABLE public.private_work_value_events TO service_role;
GRANT ALL ON TABLE public.private_work_labor_links TO service_role;
GRANT ALL ON TABLE public.private_work_cost_links TO service_role;

-- One save action, one financial result. Same pattern as time entry client_request_id:
-- the key is the operation, not the amount or the date. A second real payment uses a new key.
CREATE TABLE IF NOT EXISTS public.private_work_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  operation_key uuid NOT NULL,
  kind text NOT NULL,
  private_work_id uuid,
  billing_record_id uuid,
  payment_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT private_work_operations_kind_known CHECK (
    kind IN ('receipt', 'bill', 'collect', 'credit', 'create', 'adjust')
  ),
  CONSTRAINT private_work_operations_key_uq UNIQUE (organization_id, operation_key)
);

CREATE INDEX IF NOT EXISTS private_work_operations_work_idx
  ON public.private_work_operations (private_work_id);

ALTER TABLE public.private_work_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_work_operations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS private_work_operations_select ON public.private_work_operations;
CREATE POLICY private_work_operations_select ON public.private_work_operations
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.read'), false)
  );

DROP POLICY IF EXISTS private_work_operations_insert ON public.private_work_operations;
CREATE POLICY private_work_operations_insert ON public.private_work_operations
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
  );

DROP POLICY IF EXISTS private_work_operations_update ON public.private_work_operations;
CREATE POLICY private_work_operations_update ON public.private_work_operations
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND coalesce(app.has_org_permission(organization_id, 'private_works.manage'), false)
  );

GRANT SELECT, INSERT, UPDATE ON TABLE public.private_work_operations TO authenticated;
GRANT ALL ON TABLE public.private_work_operations TO service_role;

-- Existing billing rows stay visible. Private rows stay hidden unless this
-- release sets the transaction flag and the caller holds the new permission.
DROP POLICY IF EXISTS billing_records_tenant_select ON public.billing_records;
CREATE POLICY billing_records_tenant_select ON public.billing_records
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.read')
    AND (project_id IS NULL OR app.uwm_can_access_project_context(organization_id, project_id))
    AND app.private_work_billing_visible(source_kind, organization_id, false)
  );

DROP POLICY IF EXISTS billing_records_tenant_insert ON public.billing_records;
CREATE POLICY billing_records_tenant_insert ON public.billing_records
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND (
      app.uwm_has_permission(organization_id, 'billing.manage')
      OR app.has_org_permission(organization_id, 'boq.billing.create')
    )
    AND (project_id IS NULL OR app.uwm_can_access_project_context(organization_id, project_id))
    AND app.private_work_billing_visible(source_kind, organization_id, true)
  );

DROP POLICY IF EXISTS billing_records_tenant_update ON public.billing_records;
CREATE POLICY billing_records_tenant_update ON public.billing_records
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND (
      app.uwm_has_permission(organization_id, 'billing.manage')
      OR app.has_org_permission(organization_id, 'boq.billing.create')
    )
    AND (project_id IS NULL OR app.uwm_can_access_project_context(organization_id, project_id))
    AND app.private_work_billing_visible(source_kind, organization_id, true)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND (
      app.uwm_has_permission(organization_id, 'billing.manage')
      OR app.has_org_permission(organization_id, 'boq.billing.create')
    )
    AND (project_id IS NULL OR app.uwm_can_access_project_context(organization_id, project_id))
    AND app.private_work_billing_visible(source_kind, organization_id, true)
  );

DROP POLICY IF EXISTS billing_records_tenant_delete ON public.billing_records;
CREATE POLICY billing_records_tenant_delete ON public.billing_records
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.manage')
    AND (project_id IS NULL OR app.uwm_can_access_project_context(organization_id, project_id))
    AND app.private_work_billing_visible(source_kind, organization_id, true)
  );

DROP POLICY IF EXISTS billing_lines_tenant_select ON public.billing_lines;
CREATE POLICY billing_lines_tenant_select ON public.billing_lines
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.read')
    AND EXISTS (
      SELECT 1 FROM public.billing_records br
       WHERE br.id = billing_lines.billing_record_id
         AND br.organization_id = billing_lines.organization_id
         AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
         AND app.private_work_billing_visible(br.source_kind, br.organization_id, false)
    )
  );

DROP POLICY IF EXISTS billing_lines_tenant_insert ON public.billing_lines;
CREATE POLICY billing_lines_tenant_insert ON public.billing_lines
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND (
      app.uwm_has_permission(organization_id, 'billing.manage')
      OR app.has_org_permission(organization_id, 'boq.billing.create')
    )
    AND EXISTS (
      SELECT 1 FROM public.billing_records br
       WHERE br.id = billing_lines.billing_record_id
         AND br.organization_id = billing_lines.organization_id
         AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
         AND app.private_work_billing_visible(br.source_kind, br.organization_id, true)
    )
  );

DROP POLICY IF EXISTS billing_lines_tenant_update ON public.billing_lines;
CREATE POLICY billing_lines_tenant_update ON public.billing_lines
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.manage')
    AND EXISTS (
      SELECT 1 FROM public.billing_records br
       WHERE br.id = billing_lines.billing_record_id
         AND br.organization_id = billing_lines.organization_id
         AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
         AND app.private_work_billing_visible(br.source_kind, br.organization_id, true)
    )
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.manage')
    AND EXISTS (
      SELECT 1 FROM public.billing_records br
       WHERE br.id = billing_lines.billing_record_id
         AND br.organization_id = billing_lines.organization_id
         AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
         AND app.private_work_billing_visible(br.source_kind, br.organization_id, true)
    )
  );

DROP POLICY IF EXISTS billing_lines_tenant_delete ON public.billing_lines;
CREATE POLICY billing_lines_tenant_delete ON public.billing_lines
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.manage')
    AND EXISTS (
      SELECT 1 FROM public.billing_records br
       WHERE br.id = billing_lines.billing_record_id
         AND br.organization_id = billing_lines.organization_id
         AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
         AND app.private_work_billing_visible(br.source_kind, br.organization_id, true)
    )
  );

DROP POLICY IF EXISTS payments_tenant_select ON public.payments;
CREATE POLICY payments_tenant_select ON public.payments
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.read')
    AND (
      billing_record_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.billing_records br
         WHERE br.id = payments.billing_record_id
           AND br.organization_id = payments.organization_id
           AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
           AND app.private_work_billing_visible(br.source_kind, br.organization_id, false)
      )
    )
  );

DROP POLICY IF EXISTS payments_tenant_insert ON public.payments;
CREATE POLICY payments_tenant_insert ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.manage')
    AND (
      billing_record_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.billing_records br
         WHERE br.id = payments.billing_record_id
           AND br.organization_id = payments.organization_id
           AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
           AND app.private_work_billing_visible(br.source_kind, br.organization_id, true)
      )
    )
  );

DROP POLICY IF EXISTS payments_tenant_update ON public.payments;
CREATE POLICY payments_tenant_update ON public.payments
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.manage')
    AND (
      billing_record_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.billing_records br
         WHERE br.id = payments.billing_record_id
           AND br.organization_id = payments.organization_id
           AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
           AND app.private_work_billing_visible(br.source_kind, br.organization_id, true)
      )
    )
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.manage')
    AND (
      billing_record_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.billing_records br
         WHERE br.id = payments.billing_record_id
           AND br.organization_id = payments.organization_id
           AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
           AND app.private_work_billing_visible(br.source_kind, br.organization_id, true)
      )
    )
  );

DROP POLICY IF EXISTS payments_tenant_delete ON public.payments;
CREATE POLICY payments_tenant_delete ON public.payments
  FOR DELETE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.uwm_has_permission(organization_id, 'billing.manage')
    AND (
      billing_record_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.billing_records br
         WHERE br.id = payments.billing_record_id
           AND br.organization_id = payments.organization_id
           AND (br.project_id IS NULL OR app.uwm_can_access_project_context(br.organization_id, br.project_id))
           AND app.private_work_billing_visible(br.source_kind, br.organization_id, true)
      )
    )
  );

-- Identity. The flag app.include_private_works is SET LOCAL, so it dies with the
-- transaction and cannot leak across pooled connections. Visibility still requires
-- the caller's org permission and the billing policies' project check.

CREATE UNIQUE INDEX IF NOT EXISTS private_works_id_org_project_uq
  ON public.private_works (id, organization_id, project_id);

ALTER TABLE public.private_work_value_events
  DROP CONSTRAINT IF EXISTS private_work_value_events_work_identity_fk;
ALTER TABLE public.private_work_value_events
  ADD CONSTRAINT private_work_value_events_work_identity_fk
  FOREIGN KEY (private_work_id, organization_id, project_id)
  REFERENCES public.private_works (id, organization_id, project_id);

ALTER TABLE public.private_work_labor_links
  DROP CONSTRAINT IF EXISTS private_work_labor_links_work_identity_fk;
ALTER TABLE public.private_work_labor_links
  ADD CONSTRAINT private_work_labor_links_work_identity_fk
  FOREIGN KEY (private_work_id, organization_id, project_id)
  REFERENCES public.private_works (id, organization_id, project_id);

ALTER TABLE public.private_work_cost_links
  DROP CONSTRAINT IF EXISTS private_work_cost_links_work_identity_fk;
ALTER TABLE public.private_work_cost_links
  ADD CONSTRAINT private_work_cost_links_work_identity_fk
  FOREIGN KEY (private_work_id, organization_id, project_id)
  REFERENCES public.private_works (id, organization_id, project_id);

CREATE OR REPLACE FUNCTION app.private_work_currency_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  project_currency char(3);
  work_currency char(3);
BEGIN
  SELECT coalesce(p.currency, o.base_currency) INTO project_currency
  FROM public.projects p
  JOIN public.organizations o ON o.id = p.organization_id
  WHERE p.id = NEW.project_id
    AND p.organization_id = NEW.organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'private_work_currency project missing';
  END IF;
  IF TG_TABLE_NAME = 'private_works' THEN
    IF upper(NEW.currency) IS DISTINCT FROM upper(project_currency) THEN
      RAISE EXCEPTION 'private_work_currency mismatch';
    END IF;
    IF TG_OP = 'UPDATE'
       AND (
         NEW.project_id IS DISTINCT FROM OLD.project_id
         OR upper(NEW.currency) IS DISTINCT FROM upper(OLD.currency)
       )
       AND EXISTS (
         SELECT 1 FROM public.billing_records br
         WHERE br.organization_id = OLD.organization_id
           AND br.source_kind = 'private_work'
           AND br.source_id = OLD.id
       ) THEN
      RAISE EXCEPTION 'private_work_identity bills exist';
    END IF;
    RETURN NEW;
  END IF;
  SELECT w.currency INTO work_currency
  FROM public.private_works w
  WHERE w.id = NEW.private_work_id
    AND w.organization_id = NEW.organization_id
    AND w.project_id = NEW.project_id;
  IF work_currency IS NULL THEN
    RAISE EXCEPTION 'private_work_currency work missing';
  END IF;
  IF upper(NEW.currency) IS DISTINCT FROM upper(work_currency)
     OR upper(NEW.currency) IS DISTINCT FROM upper(project_currency) THEN
    RAISE EXCEPTION 'private_work_currency mismatch';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS private_works_currency_guard ON public.private_works;
CREATE TRIGGER private_works_currency_guard
  BEFORE INSERT OR UPDATE OF currency, project_id, organization_id ON public.private_works
  FOR EACH ROW EXECUTE FUNCTION app.private_work_currency_guard();

DROP TRIGGER IF EXISTS private_work_value_events_currency_guard ON public.private_work_value_events;
CREATE TRIGGER private_work_value_events_currency_guard
  BEFORE INSERT OR UPDATE OF currency, private_work_id, project_id, organization_id
  ON public.private_work_value_events
  FOR EACH ROW EXECUTE FUNCTION app.private_work_currency_guard();

DROP TRIGGER IF EXISTS private_work_cost_links_currency_guard ON public.private_work_cost_links;
CREATE TRIGGER private_work_cost_links_currency_guard
  BEFORE INSERT OR UPDATE OF currency, private_work_id, project_id, organization_id
  ON public.private_work_cost_links
  FOR EACH ROW EXECUTE FUNCTION app.private_work_currency_guard();

CREATE OR REPLACE FUNCTION app.private_work_billing_identity_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  work_project uuid;
  work_currency char(3);
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.source_kind = 'private_work' THEN
    IF NEW.source_kind IS DISTINCT FROM 'private_work'
       OR NEW.source_id IS DISTINCT FROM OLD.source_id
       OR NEW.project_id IS DISTINCT FROM OLD.project_id
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR upper(NEW.currency) IS DISTINCT FROM upper(OLD.currency)
       OR NEW.client_id IS NOT NULL
       OR NEW.contract_id IS NOT NULL THEN
      RAISE EXCEPTION 'private_work_billing identity immutable';
    END IF;
  END IF;
  IF NEW.source_kind IS DISTINCT FROM 'private_work' THEN
    RETURN NEW;
  END IF;
  IF NEW.contract_id IS NOT NULL OR NEW.client_id IS NOT NULL THEN
    RAISE EXCEPTION 'private_work_billing client identity';
  END IF;
  IF coalesce(NEW.retention_amount, 0) <> 0 OR coalesce(NEW.retention_held_remaining, 0) <> 0 THEN
    RAISE EXCEPTION 'private_work_billing retention';
  END IF;
  SELECT w.project_id, w.currency INTO work_project, work_currency
  FROM public.private_works w
  WHERE w.id = NEW.source_id
    AND w.organization_id = NEW.organization_id
  FOR UPDATE;
  IF work_project IS NULL THEN
    RAISE EXCEPTION 'private_work_billing source missing';
  END IF;
  IF work_project IS DISTINCT FROM NEW.project_id THEN
    RAISE EXCEPTION 'private_work_billing project mismatch';
  END IF;
  IF upper(NEW.currency) IS DISTINCT FROM upper(work_currency) THEN
    RAISE EXCEPTION 'private_work_billing currency mismatch';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS billing_records_private_work_identity ON public.billing_records;
CREATE TRIGGER billing_records_private_work_identity
  BEFORE INSERT OR UPDATE OF source_kind, source_id, contract_id, client_id,
    retention_amount, retention_held_remaining, project_id, organization_id, currency
  ON public.billing_records
  FOR EACH ROW EXECUTE FUNCTION app.private_work_billing_identity_guard();

CREATE OR REPLACE FUNCTION app.private_work_delete_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF TG_TABLE_NAME = 'private_works' THEN
    IF EXISTS (
      SELECT 1 FROM public.billing_records br
      WHERE br.source_kind = 'private_work'
        AND br.source_id = OLD.id
        AND br.organization_id = OLD.organization_id
    ) THEN
      RAISE EXCEPTION 'private_work_delete financial activity';
    END IF;
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'private_work_value_event immutable';
END;
$fn$;

DROP TRIGGER IF EXISTS private_works_delete_guard ON public.private_works;
CREATE TRIGGER private_works_delete_guard
  BEFORE DELETE ON public.private_works
  FOR EACH ROW EXECUTE FUNCTION app.private_work_delete_guard();

DROP TRIGGER IF EXISTS private_work_value_events_immutable ON public.private_work_value_events;
CREATE TRIGGER private_work_value_events_immutable
  BEFORE UPDATE OR DELETE ON public.private_work_value_events
  FOR EACH ROW EXECUTE FUNCTION app.private_work_delete_guard();

DROP POLICY IF EXISTS payment_applications_tenant_select ON public.payment_applications;
CREATE POLICY payment_applications_tenant_select ON public.payment_applications
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'billing.read')
    AND (
      billing_record_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.billing_records br
        WHERE br.id = payment_applications.billing_record_id
          AND br.organization_id = payment_applications.organization_id
          AND app.private_work_billing_visible(br.source_kind, br.organization_id, false)
      )
    )
  );

DROP POLICY IF EXISTS payment_applications_tenant_insert ON public.payment_applications;
CREATE POLICY payment_applications_tenant_insert ON public.payment_applications
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'billing.manage')
    AND (
      billing_record_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.billing_records br
        WHERE br.id = payment_applications.billing_record_id
          AND br.organization_id = payment_applications.organization_id
          AND app.private_work_billing_visible(br.source_kind, br.organization_id, true)
      )
    )
  );

-- A private receipt stays on its own bill. Applications cannot be rewritten (0039).
CREATE OR REPLACE FUNCTION app.private_work_payment_application_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  bill_kind text;
  payment_bill uuid;
  payment_client uuid;
  payment_bill_kind text;
BEGIN
  SELECT br.source_kind INTO bill_kind
  FROM public.billing_records br
  WHERE br.id = NEW.billing_record_id
    AND br.organization_id = NEW.organization_id;
  SELECT p.billing_record_id, p.client_id INTO payment_bill, payment_client
  FROM public.payments p
  WHERE p.id = NEW.payment_id
    AND p.organization_id = NEW.organization_id;
  IF payment_bill IS NOT NULL THEN
    SELECT br.source_kind INTO payment_bill_kind
    FROM public.billing_records br
    WHERE br.id = payment_bill
      AND br.organization_id = NEW.organization_id;
  END IF;
  IF bill_kind = 'private_work' AND payment_bill IS DISTINCT FROM NEW.billing_record_id THEN
    RAISE EXCEPTION 'private_work_payment mix';
  END IF;
  IF bill_kind = 'private_work' AND payment_client IS NOT NULL THEN
    RAISE EXCEPTION 'private_work_payment client';
  END IF;
  IF payment_bill_kind = 'private_work' AND payment_bill IS DISTINCT FROM NEW.billing_record_id THEN
    RAISE EXCEPTION 'private_work_payment mix';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS payment_applications_private_work_guard ON public.payment_applications;
CREATE TRIGGER payment_applications_private_work_guard
  BEFORE INSERT ON public.payment_applications
  FOR EACH ROW EXECUTE FUNCTION app.private_work_payment_application_guard();

CREATE OR REPLACE FUNCTION app.private_work_payment_identity_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  old_kind text;
BEGIN
  IF TG_OP <> 'UPDATE' OR OLD.billing_record_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT br.source_kind INTO old_kind
  FROM public.billing_records br
  WHERE br.id = OLD.billing_record_id
    AND br.organization_id = OLD.organization_id;
  IF old_kind = 'private_work' AND (
       NEW.billing_record_id IS DISTINCT FROM OLD.billing_record_id
       OR NEW.client_id IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'private_work_payment identity';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS payments_private_work_identity ON public.payments;
CREATE TRIGGER payments_private_work_identity
  BEFORE UPDATE OF billing_record_id, client_id ON public.payments
  FOR EACH ROW EXECUTE FUNCTION app.private_work_payment_identity_guard();

