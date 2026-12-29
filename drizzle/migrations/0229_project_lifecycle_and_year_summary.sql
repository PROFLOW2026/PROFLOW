-- 0229_project_lifecycle_and_year_summary.sql
-- PREPARED ONLY. Do not execute against Production or any shared database
-- without separate Owner approval after this file has been reviewed.
--
-- PURPOSE: activity periods, hold periods, financial close, management snapshots,
--          corrected allocation revisions, organization calendar days,
--          owner-only projects.close permission, and owner retention-release correction.
-- SCHEMA MUTATION: additive tables, two nullable project date columns, and
--                  nullable void columns on retention_releases.
-- DATA MUTATION: permission row and owner grant only. Historical activity
--                periods are backfilled from known dates only. Missing dates
--                are not invented.
-- RISK: backfill skips completed projects that have no actual_end_date and
--       marks those cycles missing_end_date. Frozen general_cost_months rows
--       are not rewritten.

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS execution_completed_on date,
  ADD COLUMN IF NOT EXISTS handed_over_on date;

INSERT INTO public.permissions (key, category, description) VALUES
  ('projects.close', 'projects', 'Complete execution, hand over, financially close, and reopen a project')
ON CONFLICT (key) DO UPDATE SET
  category = EXCLUDED.category,
  description = EXCLUDED.description;

INSERT INTO public.role_permissions (organization_id, role_id, permission_key)
SELECT r.organization_id, r.id, 'projects.close'
FROM public.roles r
WHERE r.key = 'owner'
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.project_activity_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  cycle_number integer NOT NULL,
  started_on date,
  execution_completed_on date,
  handed_over_on date,
  missing_end_date boolean NOT NULL DEFAULT false,
  reason text,
  notes text,
  created_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_activity_periods_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT project_activity_periods_project_cycle_uq UNIQUE (organization_id, project_id, cycle_number),
  CONSTRAINT project_activity_periods_cycle_positive CHECK (cycle_number >= 1),
  CONSTRAINT project_activity_periods_end_after_start CHECK (
    execution_completed_on IS NULL
    OR started_on IS NULL
    OR execution_completed_on >= started_on
  ),
  CONSTRAINT project_activity_periods_handover_after_end CHECK (
    handed_over_on IS NULL
    OR execution_completed_on IS NULL
    OR handed_over_on >= execution_completed_on
  ),
  CONSTRAINT project_activity_periods_missing_end_only_without_end CHECK (
    missing_end_date = false OR execution_completed_on IS NULL
  ),
  CONSTRAINT project_activity_periods_project_org_fk
    FOREIGN KEY (project_id, organization_id)
    REFERENCES public.projects (id, organization_id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS project_activity_periods_one_open_uq
  ON public.project_activity_periods (organization_id, project_id)
  WHERE execution_completed_on IS NULL AND missing_end_date = false;

CREATE INDEX IF NOT EXISTS project_activity_periods_project_idx
  ON public.project_activity_periods (organization_id, project_id);

CREATE TABLE IF NOT EXISTS public.project_hold_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  started_on date NOT NULL,
  ended_on date,
  reason text,
  created_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_hold_periods_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT project_hold_periods_end_after_start CHECK (
    ended_on IS NULL OR ended_on >= started_on
  ),
  CONSTRAINT project_hold_periods_project_org_fk
    FOREIGN KEY (project_id, organization_id)
    REFERENCES public.projects (id, organization_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS project_hold_periods_project_idx
  ON public.project_hold_periods (organization_id, project_id);

CREATE TABLE IF NOT EXISTS public.project_financial_close (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  project_id uuid NOT NULL,
  closed_on date NOT NULL,
  closed_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  notes text,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  cleared_at timestamptz,
  cleared_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_financial_close_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT project_financial_close_project_org_fk
    FOREIGN KEY (project_id, organization_id)
    REFERENCES public.projects (id, organization_id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS project_financial_close_active_project_uq
  ON public.project_financial_close (organization_id, project_id)
  WHERE cleared_at IS NULL;

CREATE TABLE IF NOT EXISTS public.management_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  kind text NOT NULL,
  period_key text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  is_original boolean NOT NULL DEFAULT true,
  reconstructed boolean NOT NULL DEFAULT false,
  captured_at timestamptz NOT NULL DEFAULT now(),
  captured_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT management_snapshots_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT management_snapshots_org_kind_period_version_uq
    UNIQUE (organization_id, kind, period_key, version),
  CONSTRAINT management_snapshots_kind_known
    CHECK (kind IN ('year_summary', 'project_close', 'month_close'))
);

CREATE INDEX IF NOT EXISTS management_snapshots_org_kind_idx
  ON public.management_snapshots (organization_id, kind, period_key);

CREATE TABLE IF NOT EXISTS public.general_cost_allocation_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  year_month text NOT NULL,
  currency char(3) NOT NULL,
  source_general_cost_month_id uuid NOT NULL,
  revision_number integer NOT NULL,
  reason text NOT NULL,
  created_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  pool_amount numeric(18, 6) NOT NULL,
  allocated_amount numeric(18, 6) NOT NULL,
  unallocatable_amount numeric(18, 6) NOT NULL,
  trigger_entity_type text,
  trigger_entity_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT general_cost_allocation_revisions_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT general_cost_allocation_revisions_source_rev_uq
    UNIQUE (organization_id, source_general_cost_month_id, revision_number),
  CONSTRAINT general_cost_allocation_revisions_source_fk
    FOREIGN KEY (source_general_cost_month_id, organization_id)
    REFERENCES public.general_cost_months (id, organization_id)
    ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.general_cost_allocation_revision_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  revision_id uuid NOT NULL,
  project_id uuid NOT NULL,
  basis_amount numeric(18, 6) NOT NULL,
  share_percent numeric(18, 6) NOT NULL,
  allocated_amount numeric(18, 6) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT general_cost_allocation_revision_lines_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT general_cost_allocation_revision_lines_revision_fk
    FOREIGN KEY (revision_id, organization_id)
    REFERENCES public.general_cost_allocation_revisions (id, organization_id)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.organization_calendar_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  calendar_date date NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  created_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organization_calendar_days_id_org_uq UNIQUE (id, organization_id),
  CONSTRAINT organization_calendar_days_org_date_uq UNIQUE (organization_id, calendar_date),
  CONSTRAINT organization_calendar_days_kind_known
    CHECK (kind IN ('holiday', 'non_working', 'working_override'))
);

-- Backfill one cycle from known dates only. Do not invent missing dates.
INSERT INTO public.project_activity_periods (
  organization_id, project_id, cycle_number, started_on, execution_completed_on,
  missing_end_date, reason
)
SELECT
  p.organization_id,
  p.id,
  1,
  p.start_date,
  p.actual_end_date,
  (p.status IN ('completed', 'archived') AND p.actual_end_date IS NULL),
  'backfill_from_existing_dates'
FROM public.projects p
WHERE p.status <> 'draft'
  AND NOT EXISTS (
    SELECT 1
    FROM public.project_activity_periods existing
    WHERE existing.organization_id = p.organization_id
      AND existing.project_id = p.id
  );

UPDATE public.projects
SET execution_completed_on = actual_end_date
WHERE execution_completed_on IS NULL
  AND actual_end_date IS NOT NULL;

ALTER TABLE public.project_activity_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_activity_periods FORCE ROW LEVEL SECURITY;
ALTER TABLE public.project_hold_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_hold_periods FORCE ROW LEVEL SECURITY;
ALTER TABLE public.project_financial_close ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_financial_close FORCE ROW LEVEL SECURITY;
ALTER TABLE public.management_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.management_snapshots FORCE ROW LEVEL SECURITY;
ALTER TABLE public.general_cost_allocation_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.general_cost_allocation_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.general_cost_allocation_revision_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.general_cost_allocation_revision_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organization_calendar_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_calendar_days FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_activity_periods_select ON public.project_activity_periods;
CREATE POLICY project_activity_periods_select ON public.project_activity_periods
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.read')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS project_activity_periods_insert ON public.project_activity_periods;
CREATE POLICY project_activity_periods_insert ON public.project_activity_periods
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.close')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS project_activity_periods_update ON public.project_activity_periods;
CREATE POLICY project_activity_periods_update ON public.project_activity_periods
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.close')
    AND app.can_access_project(organization_id, project_id)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.close')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS project_hold_periods_select ON public.project_hold_periods;
CREATE POLICY project_hold_periods_select ON public.project_hold_periods
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.read')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS project_hold_periods_insert ON public.project_hold_periods;
CREATE POLICY project_hold_periods_insert ON public.project_hold_periods
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.update')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS project_hold_periods_update ON public.project_hold_periods;
CREATE POLICY project_hold_periods_update ON public.project_hold_periods
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.update')
    AND app.can_access_project(organization_id, project_id)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.update')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS project_financial_close_select ON public.project_financial_close;
CREATE POLICY project_financial_close_select ON public.project_financial_close
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'project_financials.read')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS project_financial_close_insert ON public.project_financial_close;
CREATE POLICY project_financial_close_insert ON public.project_financial_close
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.close')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS project_financial_close_update ON public.project_financial_close;
CREATE POLICY project_financial_close_update ON public.project_financial_close
  FOR UPDATE TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.close')
    AND app.can_access_project(organization_id, project_id)
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'projects.close')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS management_snapshots_select ON public.management_snapshots;
CREATE POLICY management_snapshots_select ON public.management_snapshots
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'project_financials.read')
    AND (
      kind <> 'project_close'
      OR (
        period_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND app.can_access_project(organization_id, period_key::uuid)
      )
    )
  );

DROP POLICY IF EXISTS management_snapshots_insert ON public.management_snapshots;
CREATE POLICY management_snapshots_insert ON public.management_snapshots
  FOR INSERT TO authenticated
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.is_organization_owner(organization_id)
    AND app.has_org_permission(organization_id, 'project_financials.read')
  );

DROP POLICY IF EXISTS general_cost_allocation_revisions_select ON public.general_cost_allocation_revisions;
CREATE POLICY general_cost_allocation_revisions_select ON public.general_cost_allocation_revisions
  FOR SELECT TO authenticated
  USING (app.is_org_member(organization_id) AND app.has_org_permission(organization_id, 'project_financials.read'));

DROP POLICY IF EXISTS general_cost_allocation_revisions_insert ON public.general_cost_allocation_revisions;
CREATE POLICY general_cost_allocation_revisions_insert ON public.general_cost_allocation_revisions
  FOR INSERT TO authenticated
  WITH CHECK (app.is_org_member(organization_id) AND app.is_organization_owner(organization_id));

DROP POLICY IF EXISTS general_cost_allocation_revision_lines_insert ON public.general_cost_allocation_revision_lines;
CREATE POLICY general_cost_allocation_revision_lines_insert ON public.general_cost_allocation_revision_lines
  FOR INSERT TO authenticated
  WITH CHECK (app.is_org_member(organization_id) AND app.is_organization_owner(organization_id));

DROP POLICY IF EXISTS general_cost_allocation_revision_lines_select ON public.general_cost_allocation_revision_lines;
CREATE POLICY general_cost_allocation_revision_lines_select ON public.general_cost_allocation_revision_lines
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'project_financials.read')
    AND app.can_access_project(organization_id, project_id)
  );

DROP POLICY IF EXISTS organization_calendar_days_select ON public.organization_calendar_days;
CREATE POLICY organization_calendar_days_select ON public.organization_calendar_days
  FOR SELECT TO authenticated
  USING (app.is_org_member(organization_id));

DROP POLICY IF EXISTS organization_calendar_days_write ON public.organization_calendar_days;
CREATE POLICY organization_calendar_days_write ON public.organization_calendar_days
  FOR ALL TO authenticated
  USING (app.is_org_member(organization_id) AND app.has_org_permission(organization_id, 'org.update'))
  WITH CHECK (app.is_org_member(organization_id) AND app.has_org_permission(organization_id, 'org.update'));

GRANT SELECT, INSERT, UPDATE ON TABLE public.project_activity_periods TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.project_hold_periods TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.project_financial_close TO authenticated;
GRANT SELECT, INSERT ON TABLE public.management_snapshots TO authenticated;
GRANT SELECT, INSERT ON TABLE public.general_cost_allocation_revisions TO authenticated;
GRANT SELECT, INSERT ON TABLE public.general_cost_allocation_revision_lines TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.organization_calendar_days TO authenticated;

REVOKE DELETE ON TABLE public.project_activity_periods FROM authenticated;
REVOKE DELETE ON TABLE public.project_hold_periods FROM authenticated;
REVOKE DELETE ON TABLE public.project_financial_close FROM authenticated;
REVOKE UPDATE, DELETE ON TABLE public.management_snapshots FROM authenticated;
REVOKE UPDATE, DELETE ON TABLE public.general_cost_allocation_revisions FROM authenticated;
REVOKE UPDATE, DELETE ON TABLE public.general_cost_allocation_revision_lines FROM authenticated;

GRANT ALL ON TABLE public.project_activity_periods TO service_role;
GRANT ALL ON TABLE public.project_hold_periods TO service_role;
GRANT ALL ON TABLE public.project_financial_close TO service_role;
GRANT ALL ON TABLE public.management_snapshots TO service_role;
GRANT ALL ON TABLE public.general_cost_allocation_revisions TO service_role;
GRANT ALL ON TABLE public.general_cost_allocation_revision_lines TO service_role;
GRANT ALL ON TABLE public.organization_calendar_days TO service_role;

ALTER TABLE public.retention_releases
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS void_reason text;

CREATE OR REPLACE FUNCTION app.retention_releases_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  held numeric(18,6);
  src_currency char(3);
  org_today date;
  owner_ok boolean;
BEGIN
  IF TG_TABLE_SCHEMA IS DISTINCT FROM 'public'
     OR TG_TABLE_NAME IS DISTINCT FROM 'retention_releases' THEN
    RAISE EXCEPTION 'retention_releases: invalid trigger origin'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  owner_ok := app.is_organization_owner(COALESCE(NEW.organization_id, OLD.organization_id));

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'retention_releases: release rows are immutable'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NOT owner_ok THEN
      RAISE EXCEPTION 'retention_releases: only the organization owner can correct a release'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF OLD.voided_at IS NOT NULL THEN
      RAISE EXCEPTION 'retention_releases: a corrected release cannot be changed again'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.voided_at IS NULL
       OR NEW.id IS DISTINCT FROM OLD.id
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.side IS DISTINCT FROM OLD.side
       OR NEW.source_type IS DISTINCT FROM OLD.source_type
       OR NEW.source_id IS DISTINCT FROM OLD.source_id
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.released_on IS DISTINCT FROM OLD.released_on
       OR NEW.notes IS DISTINCT FROM OLD.notes
       OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'retention_releases: correction may only void the original release'
        USING ERRCODE = 'restrict_violation';
    END IF;
    NEW.voided_by_user_id := app.current_user_id();
    IF NEW.side = 'ap' THEN
      UPDATE public.ap_bills
         SET retention_held_remaining = retention_held_remaining + OLD.amount,
             updated_at = now()
       WHERE id = OLD.source_id
         AND organization_id = OLD.organization_id;
    ELSE
      UPDATE public.billing_records
         SET retention_held_remaining = retention_held_remaining + OLD.amount,
             updated_at = now()
       WHERE id = OLD.source_id
         AND organization_id = OLD.organization_id;
    END IF;
    RETURN NEW;
  END IF;

  IF NOT app.is_org_member(NEW.organization_id) THEN
    RAISE EXCEPTION 'retention_releases: not an organization member'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (NEW.side = 'ap' AND NOT app.has_org_permission(NEW.organization_id, 'ap.manage'))
     OR (NEW.side = 'ar' AND NOT app.has_org_permission(NEW.organization_id, 'billing.manage')) THEN
    RAISE EXCEPTION 'retention_releases: missing permission'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  NEW.created_by_user_id := app.current_user_id();
  IF NEW.created_by_user_id IS NULL THEN
    RAISE EXCEPTION 'retention_releases: creator must be the current user'
      USING ERRCODE = 'restrict_violation';
  END IF;

  SELECT (timezone(o.timezone, now()))::date INTO org_today
    FROM public.organizations o
   WHERE o.id = NEW.organization_id;
  IF org_today IS NULL THEN
    RAISE EXCEPTION 'retention_releases: organization not found'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.released_on > org_today THEN
    RAISE EXCEPTION 'retention_releases: released_on cannot be in the future'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.side = 'ap' THEN
    SELECT currency, retention_held_remaining
      INTO src_currency, held
      FROM public.ap_bills
     WHERE id = NEW.source_id
       AND organization_id = NEW.organization_id
       AND (archived_at IS NULL OR owner_ok)
       AND status IN ('open', 'partially_matched', 'matched')
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'retention_releases: vendor bill not found or not posted'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF src_currency IS DISTINCT FROM NEW.currency THEN
      RAISE EXCEPTION 'retention_releases: currency must match the bill'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.amount > held THEN
      RAISE EXCEPTION 'retention_releases: amount exceeds held remaining'
        USING ERRCODE = 'restrict_violation';
    END IF;
    INSERT INTO app.retention_release_in_progress (source_id) VALUES (NEW.source_id);
    UPDATE public.ap_bills
       SET retention_held_remaining = retention_held_remaining - NEW.amount,
           updated_at = now()
     WHERE id = NEW.source_id
       AND organization_id = NEW.organization_id;
    DELETE FROM app.retention_release_in_progress WHERE source_id = NEW.source_id;
  ELSE
    SELECT currency, retention_held_remaining
      INTO src_currency, held
      FROM public.billing_records
     WHERE id = NEW.source_id
       AND organization_id = NEW.organization_id
       AND (archived_at IS NULL OR owner_ok)
       AND status = 'finalized'
       AND kind <> 'credit_note'
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'retention_releases: billing record not found or not finalized'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF src_currency IS DISTINCT FROM NEW.currency THEN
      RAISE EXCEPTION 'retention_releases: currency must match the billing record'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.amount > held THEN
      RAISE EXCEPTION 'retention_releases: amount exceeds held remaining'
        USING ERRCODE = 'restrict_violation';
    END IF;
    INSERT INTO app.retention_release_in_progress (source_id) VALUES (NEW.source_id);
    UPDATE public.billing_records
       SET retention_held_remaining = retention_held_remaining - NEW.amount,
           updated_at = now()
     WHERE id = NEW.source_id
       AND organization_id = NEW.organization_id;
    DELETE FROM app.retention_release_in_progress WHERE source_id = NEW.source_id;
  END IF;

  RETURN NEW;
END;
$$;

-- Legacy close RPC must not replace an owner-chosen execution end with the org business day.
CREATE OR REPLACE FUNCTION app.close_project_via_closeout(
  p_organization_id uuid,
  p_project_id uuid,
  p_reason text,
  p_snapshot jsonb,
  p_actor_user_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_id uuid;
  v_status text;
  v_reason text;
  v_end date;
  v_existing date;
BEGIN
  IF p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'closeout: actor is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('app.user_id', p_actor_user_id::text, true);
  PERFORM app.closeout_assert_closer(p_organization_id, p_project_id);
  v_reason := btrim(COALESCE(p_reason, ''));
  IF length(v_reason) = 0 THEN
    RAISE EXCEPTION 'project_closeouts: close requires a reason'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF p_snapshot IS NULL THEN
    RAISE EXCEPTION 'project_closeouts: close requires a fresh financial snapshot'
      USING ERRCODE = 'restrict_violation';
  END IF;
  PERFORM app.next_gen_latch_acquire('closeout');
  BEGIN
    SELECT id, status INTO v_id, v_status
    FROM public.project_closeouts
    WHERE organization_id = p_organization_id AND project_id = p_project_id
    FOR UPDATE;
    IF v_id IS NULL THEN
      INSERT INTO public.project_closeouts (organization_id, project_id, status)
      VALUES (p_organization_id, p_project_id, 'open')
      RETURNING id INTO v_id;
      INSERT INTO public.project_closeout_events (
        organization_id, closeout_id, project_id, event_kind
      ) VALUES (
        p_organization_id, v_id, p_project_id, 'started'
      );
      v_status := 'open';
    END IF;
    IF v_status NOT IN ('open', 'ready', 'reopened') THEN
      RAISE EXCEPTION 'project_closeouts: invalid close transition'
        USING ERRCODE = 'restrict_violation';
    END IF;

    SELECT actual_end_date INTO v_existing
    FROM public.projects
    WHERE id = p_project_id AND organization_id = p_organization_id;

    BEGIN
      v_end := NULLIF(p_snapshot->>'executionEndDate', '')::date;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      v_end := NULL;
    END;
    IF v_end IS NULL THEN
      v_end := COALESCE(v_existing, app.organization_business_date(p_organization_id));
    END IF;

    UPDATE public.project_closeouts
    SET
      status = 'closed',
      financial_snapshot_json = p_snapshot,
      close_reason = v_reason,
      updated_at = clock_timestamp()
    WHERE id = v_id AND organization_id = p_organization_id;

    UPDATE public.projects
    SET
      status = 'completed',
      actual_end_date = v_end,
      execution_completed_on = v_end,
      updated_at = clock_timestamp()
    WHERE id = p_project_id AND organization_id = p_organization_id;

    UPDATE public.project_activity_periods
    SET
      execution_completed_on = v_end,
      missing_end_date = false,
      reason = v_reason,
      updated_at = clock_timestamp()
    WHERE organization_id = p_organization_id
      AND project_id = p_project_id
      AND execution_completed_on IS NULL
      AND missing_end_date = false;

    IF NOT FOUND THEN
      INSERT INTO public.project_activity_periods (
        organization_id, project_id, cycle_number, started_on, execution_completed_on,
        missing_end_date, reason, created_by_user_id
      ) VALUES (
        p_organization_id,
        p_project_id,
        COALESCE((
          SELECT MAX(cycle_number)
          FROM public.project_activity_periods
          WHERE organization_id = p_organization_id AND project_id = p_project_id
        ), 0) + 1,
        (SELECT start_date FROM public.projects WHERE id = p_project_id AND organization_id = p_organization_id),
        v_end,
        false,
        v_reason,
        p_actor_user_id
      );
    END IF;

    INSERT INTO public.project_closeout_events (
      organization_id, closeout_id, project_id, event_kind, reason, snapshot_json
    ) VALUES (
      p_organization_id, v_id, p_project_id, 'closed', v_reason, p_snapshot
    );

    PERFORM app.next_gen_latch_release('closeout');
    RETURN v_id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM app.next_gen_latch_release('closeout');
    RAISE;
  END;
END;
$fn$;

REVOKE ALL ON FUNCTION app.close_project_via_closeout(uuid, uuid, text, jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.close_project_via_closeout(uuid, uuid, text, jsonb, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION app.close_project_via_closeout(uuid, uuid, text, jsonb, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION app.close_project_via_closeout(uuid, uuid, text, jsonb, uuid) TO service_role;

-- Close and reopen require projects.close. Start / mark-ready stay on projects.update.
CREATE OR REPLACE FUNCTION app.closeout_assert_closer(
  p_organization_id uuid,
  p_project_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_kind text;
  v_actor uuid;
BEGIN
  v_actor := app.current_user_id();
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'closeout: current actor is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT app.is_org_member(p_organization_id) THEN
    RAISE EXCEPTION 'closeout: not org member'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT app.has_org_permission(p_organization_id, 'projects.close') THEN
    RAISE EXCEPTION 'closeout: requires projects.close'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT app.can_access_project(p_organization_id, p_project_id) THEN
    RAISE EXCEPTION 'closeout: project is not accessible'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT work_kind INTO v_kind
  FROM public.projects
  WHERE id = p_project_id AND organization_id = p_organization_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'closeout: project missing in organization'
      USING ERRCODE = 'no_data_found';
  END IF;
  IF v_kind IS DISTINCT FROM 'project' THEN
    RAISE EXCEPTION 'closeout: jobs and work orders cannot enter classic closeout'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN v_actor;
END;
$fn$;

REVOKE ALL ON FUNCTION app.closeout_assert_closer(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.closeout_assert_closer(uuid, uuid) FROM authenticated;
REVOKE ALL ON FUNCTION app.closeout_assert_closer(uuid, uuid) FROM anon;
GRANT EXECUTE ON FUNCTION app.closeout_assert_closer(uuid, uuid) TO service_role;

DROP FUNCTION IF EXISTS app.reopen_project_via_closeout(uuid, uuid, text);

-- Legacy reopen RPC must keep activity-cycle history and financial-close rows.
-- A new cycle starts on the owner-chosen reopen date. An open cycle is not a missing historical end.
CREATE OR REPLACE FUNCTION app.reopen_project_via_closeout(
  p_organization_id uuid,
  p_project_id uuid,
  p_reason text,
  p_reopened_on date DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_id uuid;
  v_status text;
  v_reason text;
  v_snapshot jsonb;
  v_cycle integer;
  v_actor uuid;
  v_reopened_on date;
  v_prior_end date;
BEGIN
  PERFORM app.closeout_assert_closer(p_organization_id, p_project_id);
  v_reason := btrim(COALESCE(p_reason, ''));
  IF length(v_reason) = 0 THEN
    RAISE EXCEPTION 'project_closeouts: reopen requires a reason'
      USING ERRCODE = 'restrict_violation';
  END IF;
  BEGIN
    v_actor := NULLIF(current_setting('app.user_id', true), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    v_actor := NULL;
  END;
  IF p_reopened_on IS NULL THEN
    RAISE EXCEPTION 'project_closeouts: reopen requires a reopen date'
      USING ERRCODE = 'restrict_violation';
  END IF;
  v_reopened_on := p_reopened_on;
  PERFORM app.next_gen_latch_acquire('closeout');
  BEGIN
    SELECT id, status, financial_snapshot_json INTO v_id, v_status, v_snapshot
    FROM public.project_closeouts
    WHERE organization_id = p_organization_id AND project_id = p_project_id
    FOR UPDATE;
    IF v_id IS NULL OR v_status IS DISTINCT FROM 'closed' THEN
      RAISE EXCEPTION 'project_closeouts: only closed projects can reopen'
        USING ERRCODE = 'restrict_violation';
    END IF;

    SELECT MAX(execution_completed_on) INTO v_prior_end
    FROM public.project_activity_periods
    WHERE organization_id = p_organization_id AND project_id = p_project_id;
    IF v_prior_end IS NOT NULL AND v_reopened_on <= v_prior_end THEN
      RAISE EXCEPTION 'project_closeouts: reopen date must be after the previous execution end'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.project_activity_periods
      WHERE organization_id = p_organization_id
        AND project_id = p_project_id
        AND execution_completed_on IS NULL
        AND missing_end_date = false
    ) THEN
      RAISE EXCEPTION 'project_closeouts: an open activity cycle already exists'
        USING ERRCODE = 'restrict_violation';
    END IF;

    UPDATE public.project_closeouts
    SET
      status = 'reopened',
      reopen_reason = v_reason,
      updated_at = clock_timestamp()
    WHERE id = v_id AND organization_id = p_organization_id;

    UPDATE public.projects
    SET
      status = 'active',
      actual_end_date = NULL,
      execution_completed_on = NULL,
      handed_over_on = NULL,
      updated_at = clock_timestamp()
    WHERE id = p_project_id AND organization_id = p_organization_id;

    SELECT COALESCE(MAX(cycle_number), 0) + 1 INTO v_cycle
    FROM public.project_activity_periods
    WHERE organization_id = p_organization_id AND project_id = p_project_id;

    INSERT INTO public.project_activity_periods (
      organization_id, project_id, cycle_number, started_on, execution_completed_on,
      handed_over_on, missing_end_date, reason, created_by_user_id
    ) VALUES (
      p_organization_id, p_project_id, v_cycle, v_reopened_on, NULL, NULL, false, v_reason, v_actor
    );

    UPDATE public.project_financial_close
    SET
      cleared_at = clock_timestamp(),
      cleared_by_user_id = v_actor,
      updated_at = clock_timestamp()
    WHERE organization_id = p_organization_id
      AND project_id = p_project_id
      AND cleared_at IS NULL;

    INSERT INTO public.project_closeout_events (
      organization_id, closeout_id, project_id, event_kind, reason, snapshot_json
    ) VALUES (
      p_organization_id, v_id, p_project_id, 'reopened', v_reason, v_snapshot
    );

    PERFORM app.next_gen_latch_release('closeout');
    RETURN v_id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM app.next_gen_latch_release('closeout');
    RAISE;
  END;
END;
$fn$;

REVOKE ALL ON FUNCTION app.reopen_project_via_closeout(uuid, uuid, text, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reopen_project_via_closeout(uuid, uuid, text, date) FROM authenticated;
REVOKE ALL ON FUNCTION app.reopen_project_via_closeout(uuid, uuid, text, date) FROM anon;
GRANT EXECUTE ON FUNCTION app.reopen_project_via_closeout(uuid, uuid, text, date) TO service_role;

CREATE OR REPLACE FUNCTION app.prevent_saved_history_rewrite()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  RAISE EXCEPTION '%: saved history cannot be rewritten or deleted', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$fn$;

DROP TRIGGER IF EXISTS management_snapshots_immutable ON public.management_snapshots;
CREATE TRIGGER management_snapshots_immutable
  BEFORE UPDATE OR DELETE ON public.management_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION app.prevent_saved_history_rewrite();

DROP TRIGGER IF EXISTS general_cost_allocation_revisions_immutable ON public.general_cost_allocation_revisions;
CREATE TRIGGER general_cost_allocation_revisions_immutable
  BEFORE UPDATE OR DELETE ON public.general_cost_allocation_revisions
  FOR EACH ROW
  EXECUTE FUNCTION app.prevent_saved_history_rewrite();

DROP TRIGGER IF EXISTS general_cost_allocation_revision_lines_immutable ON public.general_cost_allocation_revision_lines;
CREATE TRIGGER general_cost_allocation_revision_lines_immutable
  BEFORE UPDATE OR DELETE ON public.general_cost_allocation_revision_lines
  FOR EACH ROW
  EXECUTE FUNCTION app.prevent_saved_history_rewrite();

CREATE OR REPLACE FUNCTION app.project_financial_close_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'project_financial_close: history cannot be deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.cleared_at IS NOT NULL THEN
    RAISE EXCEPTION 'project_financial_close: a cleared close cannot be changed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.cleared_at IS NULL
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.closed_on IS DISTINCT FROM OLD.closed_on
     OR NEW.closed_by_user_id IS DISTINCT FROM OLD.closed_by_user_id
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'project_financial_close: only clearing an active close is allowed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS project_financial_close_guard ON public.project_financial_close;
CREATE TRIGGER project_financial_close_guard
  BEFORE UPDATE OR DELETE ON public.project_financial_close
  FOR EACH ROW
  EXECUTE FUNCTION app.project_financial_close_guard();

CREATE OR REPLACE FUNCTION app.project_activity_periods_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'project_activity_periods: history cannot be deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.started_on IS NOT NULL AND NEW.execution_completed_on IS NOT NULL
     AND NEW.execution_completed_on < NEW.started_on THEN
    RAISE EXCEPTION 'project_activity_periods: end date is before start date'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.project_activity_periods other
    WHERE other.organization_id = NEW.organization_id
      AND other.project_id = NEW.project_id
      AND other.id IS DISTINCT FROM NEW.id
      AND COALESCE(other.started_on, DATE '0001-01-01')
          <= COALESCE(NEW.execution_completed_on, DATE '9999-12-31')
      AND COALESCE(NEW.started_on, DATE '0001-01-01')
          <= COALESCE(other.execution_completed_on, DATE '9999-12-31')
  ) THEN
    RAISE EXCEPTION 'project_activity_periods: activity cycles cannot overlap'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS project_activity_periods_guard ON public.project_activity_periods;
CREATE TRIGGER project_activity_periods_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.project_activity_periods
  FOR EACH ROW
  EXECUTE FUNCTION app.project_activity_periods_guard();

CREATE OR REPLACE FUNCTION app.project_hold_periods_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'project_hold_periods: history cannot be deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.ended_on IS NOT NULL AND NEW.ended_on < NEW.started_on THEN
    RAISE EXCEPTION 'project_hold_periods: end date is before start date'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.project_hold_periods other
    WHERE other.organization_id = NEW.organization_id
      AND other.project_id = NEW.project_id
      AND other.id IS DISTINCT FROM NEW.id
      AND other.started_on <= COALESCE(NEW.ended_on, DATE '9999-12-31')
      AND NEW.started_on <= COALESCE(other.ended_on, DATE '9999-12-31')
  ) THEN
    RAISE EXCEPTION 'project_hold_periods: hold periods cannot overlap'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS project_hold_periods_guard ON public.project_hold_periods;
CREATE TRIGGER project_hold_periods_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.project_hold_periods
  FOR EACH ROW
  EXECUTE FUNCTION app.project_hold_periods_guard();
