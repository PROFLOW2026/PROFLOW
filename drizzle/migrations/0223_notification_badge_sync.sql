-- 0223: Notification badge snapshot contract and per-family watermarks.
-- PREPARED ONLY. Do not apply to Production or any shared database without a separate Owner approval.
-- Additive. Existing snapshot rows stay. valid_until stays null, so they are not fresh.
-- Current application code keeps working: every new column has a default.

ALTER TABLE public.notification_attention_badge_snapshots
  ADD COLUMN IF NOT EXISTS cc_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS persisted_at_compute integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS replaced_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS cc_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS permission_fingerprint text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS access_scope text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS family_epochs jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS generation bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS valid_until timestamptz NULL,
  ADD COLUMN IF NOT EXISTS refresh_owner uuid NULL,
  ADD COLUMN IF NOT EXISTS refresh_until timestamptz NULL,
  ADD COLUMN IF NOT EXISTS last_error_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS consecutive_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz NULL;

ALTER TABLE public.notification_attention_badge_snapshots
  DROP CONSTRAINT IF EXISTS notification_attention_badge_snapshots_cc_count_nonneg;
ALTER TABLE public.notification_attention_badge_snapshots
  ADD CONSTRAINT notification_attention_badge_snapshots_cc_count_nonneg
  CHECK (cc_count >= 0);

ALTER TABLE public.notification_attention_badge_snapshots
  DROP CONSTRAINT IF EXISTS notification_attention_badge_snapshots_failures_nonneg;
ALTER TABLE public.notification_attention_badge_snapshots
  ADD CONSTRAINT notification_attention_badge_snapshots_failures_nonneg
  CHECK (consecutive_failures >= 0);

CREATE TABLE IF NOT EXISTS public.notification_badge_source_watermarks (
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  source_family text NOT NULL,
  epoch bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  dirty_at timestamptz NULL,
  CONSTRAINT notification_badge_source_watermarks_epoch_nonneg CHECK (epoch >= 0),
  PRIMARY KEY (organization_id, source_family)
);

CREATE INDEX IF NOT EXISTS notification_badge_source_watermarks_dirty_idx
  ON public.notification_badge_source_watermarks (dirty_at)
  WHERE dirty_at IS NOT NULL;

ALTER TABLE public.notification_badge_source_watermarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_badge_source_watermarks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_badge_source_watermarks_read ON public.notification_badge_source_watermarks;
CREATE POLICY notification_badge_source_watermarks_read
  ON public.notification_badge_source_watermarks
  FOR SELECT TO authenticated
  USING (app.is_org_member(organization_id));

DROP POLICY IF EXISTS notification_badge_source_watermarks_service ON public.notification_badge_source_watermarks;
CREATE POLICY notification_badge_source_watermarks_service
  ON public.notification_badge_source_watermarks
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON public.notification_badge_source_watermarks FROM authenticated;
GRANT SELECT ON public.notification_badge_source_watermarks TO authenticated;
GRANT ALL PRIVILEGES ON public.notification_badge_source_watermarks TO service_role;

-- Table-level SELECT cannot be removed for one column. Stored bell items live here,
-- with no grant to authenticated, anon, or PUBLIC. The visible-items function is the only read.
CREATE TABLE IF NOT EXISTS public.notification_badge_stored_items (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  cc_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (organization_id, user_id),
  CONSTRAINT notification_badge_stored_items_snapshot_fkey
    FOREIGN KEY (organization_id, user_id)
    REFERENCES public.notification_attention_badge_snapshots (organization_id, user_id)
    ON DELETE CASCADE
);
ALTER TABLE public.notification_badge_stored_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_badge_stored_items FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_badge_stored_items FROM PUBLIC, anon, authenticated, service_role;

-- Write follows the business change permission. Read of the snapshot stays notifications.read.
-- A task comment permission does not write a family.
CREATE OR REPLACE FUNCTION app.notification_badge_family_writable(
  p_organization_id uuid,
  p_source_family text
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  -- NULL from a permission helper is a denial. OR NULL must not become permission.
  SELECT coalesce(CASE p_source_family
    WHEN 'finance_ar' THEN coalesce(app.has_org_permission(p_organization_id, 'billing.manage'), false)
    WHEN 'finance_ap' THEN
      coalesce(app.has_org_permission(p_organization_id, 'ap.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'vendors.manage'), false)
    WHEN 'attendance' THEN
      coalesce(app.has_org_permission(p_organization_id, 'attendance.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'attendance.self'), false)
    WHEN 'expenses' THEN
      coalesce(app.has_org_permission(p_organization_id, 'expenses.create'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'expenses.update'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'expenses.finalize'), false)
    WHEN 'payroll' THEN
      coalesce(app.has_org_permission(p_organization_id, 'workforce.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'workforce.cost.manage'), false)
    WHEN 'projects_budget' THEN
      coalesce(app.has_org_permission(p_organization_id, 'projects.update'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'expenses.finalize'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'expenses.update'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'workforce.cost.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'contracts.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'ap.manage'), false)
    WHEN 'approvals' THEN
      coalesce(app.has_org_permission(p_organization_id, 'approvals.decide'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'approvals.manage'), false)
    WHEN 'planning' THEN coalesce(app.has_org_permission(p_organization_id, 'planning.write'), false)
    WHEN 'compliance' THEN coalesce(app.has_org_permission(p_organization_id, 'compliance.manage'), false)
    WHEN 'maintenance' THEN
      coalesce(app.has_org_permission(p_organization_id, 'assets.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'projects.update'), false)
    WHEN 'boq' THEN
      coalesce(app.has_org_permission(p_organization_id, 'boq.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'boq.progress.submit'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'boq.progress.approve'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'contracts.manage'), false)
    WHEN 'ocr' THEN coalesce(app.has_org_permission(p_organization_id, 'documents.manage'), false)
    WHEN 'field' THEN
      coalesce(app.has_org_permission(p_organization_id, 'safety.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'field_ops.manage'), false)
    WHEN 'closeout' THEN coalesce(app.has_org_permission(p_organization_id, 'projects.update'), false)
    WHEN 'automations' THEN
      coalesce(app.has_org_permission(p_organization_id, 'automations.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'projects.update'), false)
    WHEN 'communications' THEN
      coalesce(app.has_org_permission(p_organization_id, 'communications.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'projects.update'), false)
    WHEN 'storage' THEN coalesce(app.has_org_permission(p_organization_id, 'documents.manage'), false)
    WHEN 'statutory' THEN
      coalesce(app.has_org_permission(p_organization_id, 'billing.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'documents.manage'), false)
    WHEN 'tasks' THEN
      coalesce(app.has_org_permission(p_organization_id, 'tasks.create'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'tasks.update'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'tasks.assign'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'tasks.manage_all'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'tasks.approve'), false)
    WHEN 'dg' THEN
      coalesce(app.has_org_permission(p_organization_id, 'projects.update'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'procurement.manage'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'field_ops.manage'), false)
    WHEN 'item_state' THEN coalesce(app.has_org_permission(p_organization_id, 'command_center.read'), false)
    ELSE false
  END, false);
$fn$;

-- Read gates match the families the bell is allowed to show. Write gates stay on the bump.
CREATE OR REPLACE FUNCTION app.notification_badge_family_readable(
  p_organization_id uuid,
  p_source_family text
) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  SELECT coalesce(CASE p_source_family
    WHEN 'finance_ar' THEN coalesce(app.has_org_permission(p_organization_id, 'billing.read'), false)
    WHEN 'finance_ap' THEN coalesce(app.has_org_permission(p_organization_id, 'ap.read'), false)
    WHEN 'attendance' THEN
      coalesce(app.has_org_permission(p_organization_id, 'attendance.read'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'attendance.self'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'workforce.read'), false)
    WHEN 'expenses' THEN coalesce(app.has_org_permission(p_organization_id, 'expenses.read'), false)
    WHEN 'payroll' THEN
      coalesce(app.has_org_permission(p_organization_id, 'workforce.read'), false)
      OR coalesce(app.has_org_permission(p_organization_id, 'workforce.cost.read'), false)
    WHEN 'projects_budget' THEN coalesce(app.has_org_permission(p_organization_id, 'project_financials.read'), false)
    WHEN 'approvals' THEN coalesce(app.has_org_permission(p_organization_id, 'approvals.read'), false)
    WHEN 'planning' THEN coalesce(app.has_org_permission(p_organization_id, 'planning.read'), false)
    WHEN 'compliance' THEN coalesce(app.has_org_permission(p_organization_id, 'compliance.read'), false)
    WHEN 'maintenance' THEN coalesce(app.has_org_permission(p_organization_id, 'projects.read'), false)
    WHEN 'boq' THEN coalesce(app.has_org_permission(p_organization_id, 'boq.read'), false)
    WHEN 'ocr' THEN coalesce(app.has_org_permission(p_organization_id, 'documents.read'), false)
    WHEN 'field' THEN coalesce(app.has_org_permission(p_organization_id, 'safety.read'), false)
    WHEN 'closeout' THEN coalesce(app.has_org_permission(p_organization_id, 'projects.read'), false)
    WHEN 'automations' THEN coalesce(app.has_org_permission(p_organization_id, 'projects.read'), false)
    WHEN 'communications' THEN coalesce(app.has_org_permission(p_organization_id, 'projects.read'), false)
    WHEN 'storage' THEN coalesce(app.has_org_permission(p_organization_id, 'documents.read'), false)
    WHEN 'statutory' THEN coalesce(app.has_org_permission(p_organization_id, 'documents.read'), false)
    WHEN 'tasks' THEN coalesce(app.has_org_permission(p_organization_id, 'tasks.read'), false)
    WHEN 'dg' THEN coalesce(app.has_org_permission(p_organization_id, 'projects.read'), false)
    WHEN 'item_state' THEN coalesce(app.has_org_permission(p_organization_id, 'command_center.read'), false)
    ELSE false
  END, false);
$fn$;

CREATE OR REPLACE FUNCTION app.bump_notification_badge_watermark(
  p_organization_id uuid,
  p_source_family text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE
     OR coalesce(app.notification_badge_family_writable(p_organization_id, p_source_family), false) IS NOT TRUE THEN
    RAISE EXCEPTION 'notification watermark denied' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.notification_badge_source_watermarks (
    organization_id, source_family, epoch, updated_at, dirty_at
  ) VALUES (
    p_organization_id, p_source_family, 1, now(), NULL
  )
  ON CONFLICT (organization_id, source_family) DO UPDATE
    SET epoch = public.notification_badge_source_watermarks.epoch + 1,
        updated_at = now(),
        dirty_at = NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION app.mark_notification_badge_watermark_dirty(
  p_organization_id uuid,
  p_source_family text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE
     OR coalesce(app.notification_badge_family_writable(p_organization_id, p_source_family), false) IS NOT TRUE THEN
    RAISE EXCEPTION 'notification watermark denied' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.notification_badge_source_watermarks (
    organization_id, source_family, epoch, updated_at, dirty_at
  ) VALUES (
    p_organization_id, p_source_family, 1, now(), now()
  )
  ON CONFLICT (organization_id, source_family) DO UPDATE
    SET epoch = public.notification_badge_source_watermarks.epoch + 1,
        dirty_at = now(),
        updated_at = now();
END;
$fn$;

REVOKE ALL ON FUNCTION app.notification_badge_family_writable(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.bump_notification_badge_watermark(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.mark_notification_badge_watermark_dirty(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.notification_badge_family_writable(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.bump_notification_badge_watermark(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.mark_notification_badge_watermark_dirty(uuid, text) TO authenticated, service_role;

-- Worker path. No pinned user, and the session role is not a browser role.
-- current_user is the function owner inside SECURITY DEFINER, so it is not consulted.
-- A browser role cannot SET ROLE to the database owner, and cannot EXECUTE this function.
CREATE OR REPLACE FUNCTION app.bump_notification_badge_watermark_worker(
  p_organization_id uuid,
  p_source_family text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF current_setting('role', true) IN ('authenticated', 'anon')
     OR app.current_user_id() IS NOT NULL
     OR p_organization_id IS NULL
     OR p_source_family NOT IN (
       'finance_ar', 'finance_ap', 'attendance', 'expenses', 'payroll', 'projects_budget',
       'approvals', 'planning', 'compliance', 'maintenance', 'boq', 'ocr', 'field',
       'closeout', 'automations', 'communications', 'storage', 'statutory', 'tasks', 'dg',
       'item_state'
     )
     OR NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_organization_id) THEN
    RAISE EXCEPTION 'notification watermark denied' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.notification_badge_source_watermarks (
    organization_id, source_family, epoch, updated_at, dirty_at
  ) VALUES (
    p_organization_id, p_source_family, 1, now(), NULL
  )
  ON CONFLICT (organization_id, source_family) DO UPDATE
    SET epoch = public.notification_badge_source_watermarks.epoch + 1,
        updated_at = now(),
        dirty_at = NULL;
END;
$fn$;

CREATE OR REPLACE FUNCTION app.bump_notification_badge_watermark_auto(
  p_organization_id uuid,
  p_source_family text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF app.current_user_id() IS NULL
     AND current_setting('role', true) IS DISTINCT FROM 'authenticated'
     AND current_setting('role', true) IS DISTINCT FROM 'anon' THEN
    PERFORM app.bump_notification_badge_watermark_worker(p_organization_id, p_source_family);
    RETURN;
  END IF;
  PERFORM app.bump_notification_badge_watermark(p_organization_id, p_source_family);
END;
$fn$;

REVOKE ALL ON FUNCTION app.bump_notification_badge_watermark_worker(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.bump_notification_badge_watermark_auto(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.bump_notification_badge_watermark_worker(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION app.bump_notification_badge_watermark_auto(uuid, text) TO authenticated, service_role;

-- Direct authenticated writes may still change the legacy count column.
-- Lease, generation, and stored Command Center items move only through the functions below.
CREATE OR REPLACE FUNCTION app.guard_notification_badge_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF current_user::text NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.cc_count IS DISTINCT FROM 0
       OR NEW.persisted_at_compute IS DISTINCT FROM 0
       OR NEW.replaced_keys IS DISTINCT FROM '[]'::jsonb
       OR NEW.cc_items IS DISTINCT FROM '[]'::jsonb
       OR coalesce(NEW.permission_fingerprint, '') <> ''
       OR coalesce(NEW.access_scope, '') <> ''
       OR NEW.family_epochs IS DISTINCT FROM '{}'::jsonb
       OR coalesce(NEW.generation, 0) <> 0
       OR NEW.valid_until IS NOT NULL
       OR NEW.refresh_owner IS NOT NULL
       OR NEW.refresh_until IS NOT NULL
       OR NEW.last_error_at IS NOT NULL
       OR coalesce(NEW.consecutive_failures, 0) <> 0
       OR NEW.next_retry_at IS NOT NULL THEN
      RAISE EXCEPTION 'notification snapshot denied' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.cc_count IS DISTINCT FROM OLD.cc_count
     OR NEW.persisted_at_compute IS DISTINCT FROM OLD.persisted_at_compute
     OR NEW.replaced_keys IS DISTINCT FROM OLD.replaced_keys
     OR NEW.cc_items IS DISTINCT FROM OLD.cc_items
     OR NEW.permission_fingerprint IS DISTINCT FROM OLD.permission_fingerprint
     OR NEW.access_scope IS DISTINCT FROM OLD.access_scope
     OR NEW.family_epochs IS DISTINCT FROM OLD.family_epochs
     OR NEW.generation IS DISTINCT FROM OLD.generation
     OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
     OR NEW.refresh_owner IS DISTINCT FROM OLD.refresh_owner
     OR NEW.refresh_until IS DISTINCT FROM OLD.refresh_until
     OR NEW.last_error_at IS DISTINCT FROM OLD.last_error_at
     OR NEW.consecutive_failures IS DISTINCT FROM OLD.consecutive_failures
     OR NEW.next_retry_at IS DISTINCT FROM OLD.next_retry_at THEN
    RAISE EXCEPTION 'notification snapshot denied' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS notification_attention_badge_snapshots_guard ON public.notification_attention_badge_snapshots;
CREATE TRIGGER notification_attention_badge_snapshots_guard
  BEFORE INSERT OR UPDATE ON public.notification_attention_badge_snapshots
  FOR EACH ROW
  EXECUTE FUNCTION app.guard_notification_badge_snapshot();

CREATE OR REPLACE FUNCTION app.notification_badge_live_access_scope(
  p_organization_id uuid,
  p_user_id uuid
) RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  SELECT CASE
    WHEN app.current_user_id() IS DISTINCT FROM p_user_id
      OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE THEN ''
    ELSE
      coalesce((
        SELECT s.value->>'mode'
        FROM public.organization_settings s
        WHERE s.organization_id = p_organization_id
          AND s.key = 'project_access_mode'
      ), 'selected')
      || '|' ||
      coalesce((
        SELECT string_agg(g.project_id::text || ':' || g.access_level, ',' ORDER BY g.project_id)
        FROM public.project_access_grants g
        WHERE g.organization_id = p_organization_id
          AND g.user_id = p_user_id
      ), '')
      || '|' ||
      coalesce((
        SELECT string_agg(pm.project_id::text || ':' || pmc.capability, ',' ORDER BY pm.project_id, pmc.capability)
        FROM public.project_members pm
        JOIN public.project_member_capabilities pmc
          ON pmc.member_id = pm.id
         AND pmc.organization_id = pm.organization_id
        WHERE pm.organization_id = p_organization_id
          AND pm.user_id = p_user_id
          AND pm.status = 'active'
      ), '')
  END;
$fn$;

CREATE OR REPLACE FUNCTION app.notification_badge_live_fingerprint(
  p_organization_id uuid,
  p_user_id uuid
) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  employee_user boolean;
  live_fingerprint text;
BEGIN
  IF app.current_user_id() IS DISTINCT FROM p_user_id
     OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE THEN
    RETURN '';
  END IF;
  SELECT EXISTS (
    SELECT 1
    FROM public.role_assignments ra
    JOIN public.roles r ON r.id = ra.role_id
    JOIN public.employee_app_accounts account
      ON account.organization_id = ra.organization_id
     AND account.user_id = ra.user_id
     AND account.status = 'active'
    WHERE ra.organization_id = p_organization_id
      AND ra.user_id = p_user_id
      AND ra.project_id IS NULL
      AND r.key = 'employee'
  ) INTO employee_user;
  IF employee_user THEN
    SELECT coalesce(string_agg(DISTINCT key, E'\n' ORDER BY key), '')
    INTO live_fingerprint
    FROM (
      SELECT 'attendance.self'::text AS key
      UNION
      SELECT 'notifications.read'::text
      UNION
      SELECT g.permission_key
      FROM public.employee_permission_grants g
      JOIN public.employee_app_accounts account
        ON account.organization_id = g.organization_id
       AND account.employee_id = g.employee_id
      WHERE account.organization_id = p_organization_id
        AND account.user_id = p_user_id
        AND account.status = 'active'
        AND g.granted
    ) keys;
  ELSE
    SELECT coalesce(string_agg(DISTINCT rp.permission_key, E'\n' ORDER BY rp.permission_key), '')
    INTO live_fingerprint
    FROM public.role_assignments ra
    JOIN public.role_permissions rp ON rp.role_id = ra.role_id
    WHERE ra.organization_id = p_organization_id
      AND ra.user_id = p_user_id
      AND ra.project_id IS NULL;
  END IF;
  RETURN coalesce(live_fingerprint, '');
END;
$fn$;

-- True when a collect may start. Fresh rows and backoff rows stay unclaimed.
CREATE OR REPLACE FUNCTION app.notification_badge_collect_required(
  p_organization_id uuid,
  p_user_id uuid
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  row_until timestamptz;
  row_fingerprint text;
  row_scope text;
  row_epochs jsonb;
  row_retry timestamptz;
  moved boolean;
BEGIN
  IF app.current_user_id() IS DISTINCT FROM p_user_id
     OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE THEN
    RETURN false;
  END IF;
  SELECT
    snap.valid_until,
    snap.permission_fingerprint,
    coalesce(snap.access_scope, ''),
    coalesce(snap.family_epochs, '{}'::jsonb),
    snap.next_retry_at
  INTO row_until, row_fingerprint, row_scope, row_epochs, row_retry
  FROM public.notification_attention_badge_snapshots snap
  WHERE snap.organization_id = p_organization_id
    AND snap.user_id = p_user_id;
  IF NOT FOUND THEN
    RETURN true;
  END IF;
  -- A failed collect leaves the stored epochs behind. Watermark movement must not
  -- skip the backoff, or every later request starts the collectors again.
  -- A permission or access-scope change still collects.
  IF row_retry IS NOT NULL AND row_retry > now()
     AND coalesce(row_fingerprint, '') IS NOT DISTINCT FROM app.notification_badge_live_fingerprint(p_organization_id, p_user_id)
     AND row_scope IS NOT DISTINCT FROM app.notification_badge_live_access_scope(p_organization_id, p_user_id) THEN
    RETURN false;
  END IF;
  moved :=
    coalesce(row_fingerprint, '') IS DISTINCT FROM app.notification_badge_live_fingerprint(p_organization_id, p_user_id)
    OR row_scope IS DISTINCT FROM app.notification_badge_live_access_scope(p_organization_id, p_user_id)
    OR EXISTS (
      SELECT 1
      FROM public.notification_badge_source_watermarks w
      WHERE w.organization_id = p_organization_id
        AND coalesce(app.notification_badge_family_readable(p_organization_id, w.source_family), false)
        AND (
          w.dirty_at IS NOT NULL
          OR w.epoch IS DISTINCT FROM COALESCE((row_epochs ->> w.source_family)::bigint, 0)
        )
    );
  IF moved THEN
    RETURN true;
  END IF;
  IF row_until IS NOT NULL AND row_until > now() THEN
    RETURN false;
  END IF;
  IF row_retry IS NOT NULL AND row_retry > now() THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$fn$;

CREATE OR REPLACE FUNCTION app.claim_notification_badge_refresh(
  p_organization_id uuid,
  p_user_id uuid
) RETURNS TABLE (generation bigint, family_epochs jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF app.current_user_id() IS DISTINCT FROM p_user_id
     OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE THEN
    RETURN;
  END IF;
  -- Wait until any in-flight collect commits, then re-read. The lease stays on the
  -- caller's transaction, so another request must not decide from the pre-lock row.
  -- The wait is local to this transaction. It is not a database-wide lock_timeout.
  PERFORM set_config('lock_timeout', '3s', true);
  BEGIN
    PERFORM 1
    FROM public.notification_attention_badge_snapshots
    WHERE organization_id = p_organization_id
      AND user_id = p_user_id
    FOR UPDATE;
  EXCEPTION
    WHEN lock_not_available THEN
      PERFORM set_config('lock_timeout', '0', true);
      RETURN;
  END;
  PERFORM set_config('lock_timeout', '0', true);
  -- A snapshot that is already fresh, or still inside backoff, is not claimed again.
  -- Watermark movement does not skip backoff. A permission change still collects.
  IF NOT app.notification_badge_collect_required(p_organization_id, p_user_id) THEN
    RETURN;
  END IF;
  RETURN QUERY
  UPDATE public.notification_attention_badge_snapshots
  SET refresh_owner = p_user_id,
      refresh_until = now() + interval '20 seconds',
      generation = notification_attention_badge_snapshots.generation + 1
  WHERE organization_id = p_organization_id
    AND user_id = p_user_id
    AND (refresh_until IS NULL OR refresh_until <= now())
  RETURNING notification_attention_badge_snapshots.generation,
            notification_attention_badge_snapshots.family_epochs;
  IF FOUND THEN
    RETURN;
  END IF;
  RETURN QUERY
  INSERT INTO public.notification_attention_badge_snapshots (
    organization_id, user_id, active_attention_count, updated_at, refresh_owner, refresh_until
  ) VALUES (
    p_organization_id, p_user_id, 0, now(), p_user_id, now() + interval '20 seconds'
  )
  ON CONFLICT (organization_id, user_id) DO NOTHING
  RETURNING notification_attention_badge_snapshots.generation,
            notification_attention_badge_snapshots.family_epochs;
END;
$fn$;

CREATE OR REPLACE FUNCTION app.extend_notification_badge_lease(
  p_organization_id uuid,
  p_user_id uuid,
  p_generation bigint
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  updated_count integer;
BEGIN
  IF app.current_user_id() IS DISTINCT FROM p_user_id
     OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE THEN
    RETURN false;
  END IF;
  UPDATE public.notification_attention_badge_snapshots
  SET refresh_until = now() + interval '20 seconds'
  WHERE organization_id = p_organization_id
    AND user_id = p_user_id
    AND refresh_owner = p_user_id
    AND generation = p_generation;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count > 0;
END;
$fn$;

CREATE OR REPLACE FUNCTION app.write_notification_badge_refresh(
  p_organization_id uuid,
  p_user_id uuid,
  p_generation bigint,
  p_start_epochs jsonb,
  p_cc_count integer,
  p_persisted_at_compute integer,
  p_replaced_keys jsonb,
  p_fingerprint text,
  p_access_scope text,
  p_epochs jsonb,
  p_valid_until timestamptz,
  p_cc_items jsonb,
  p_active_attention_count integer
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  updated_count integer;
BEGIN
  IF app.current_user_id() IS DISTINCT FROM p_user_id
     OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE
     OR p_access_scope IS DISTINCT FROM app.notification_badge_live_access_scope(p_organization_id, p_user_id)
     OR p_fingerprint IS DISTINCT FROM app.notification_badge_live_fingerprint(p_organization_id, p_user_id) THEN
    RETURN false;
  END IF;
  -- A readable watermark that moved during the collect is not the epoch this write claims.
  IF EXISTS (
    SELECT 1
    FROM public.notification_badge_source_watermarks w
    WHERE w.organization_id = p_organization_id
      AND coalesce(app.notification_badge_family_readable(p_organization_id, w.source_family), false)
      AND (
        NOT (p_epochs ? w.source_family)
        OR w.epoch IS DISTINCT FROM COALESCE((p_epochs ->> w.source_family)::bigint, -1)
      )
  ) THEN
    RETURN false;
  END IF;
  UPDATE public.notification_attention_badge_snapshots
  SET cc_count = p_cc_count,
      persisted_at_compute = p_persisted_at_compute,
      replaced_keys = p_replaced_keys,
      permission_fingerprint = p_fingerprint,
      access_scope = p_access_scope,
      family_epochs = p_epochs,
      generation = generation + 1,
      valid_until = p_valid_until,
      cc_items = '[]'::jsonb,
      active_attention_count = p_active_attention_count,
      updated_at = now(),
      refresh_owner = NULL,
      refresh_until = NULL,
      last_error_at = NULL,
      consecutive_failures = 0,
      next_retry_at = NULL
  WHERE organization_id = p_organization_id
    AND user_id = p_user_id
    AND refresh_owner = p_user_id
    AND refresh_until > now()
    AND generation = p_generation
    AND family_epochs = p_start_epochs;
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count = 0 THEN
    RETURN false;
  END IF;
  INSERT INTO public.notification_badge_stored_items (
    organization_id, user_id, cc_items
  ) VALUES (
    p_organization_id, p_user_id, p_cc_items
  )
  ON CONFLICT (organization_id, user_id) DO UPDATE
    SET cc_items = EXCLUDED.cc_items;
  UPDATE public.notification_badge_source_watermarks w
  SET dirty_at = NULL
  WHERE w.organization_id = p_organization_id
    AND w.dirty_at IS NOT NULL
    AND p_epochs ? w.source_family
    AND w.epoch = COALESCE((p_epochs ->> w.source_family)::bigint, w.epoch);
  RETURN true;
END;
$fn$;

CREATE OR REPLACE FUNCTION app.fail_notification_badge_refresh(
  p_organization_id uuid,
  p_user_id uuid,
  p_generation bigint
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF app.current_user_id() IS DISTINCT FROM p_user_id
     OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE THEN
    RETURN;
  END IF;
  UPDATE public.notification_attention_badge_snapshots
  SET refresh_owner = NULL,
      refresh_until = NULL,
      last_error_at = now(),
      consecutive_failures = consecutive_failures + 1,
      next_retry_at = now() + least(
        interval '15 minutes',
        make_interval(secs => (30 * power(2, consecutive_failures))::int)
      )
  WHERE organization_id = p_organization_id
    AND user_id = p_user_id
    AND refresh_owner = p_user_id
    AND generation = p_generation;
END;
$fn$;

-- Used after the collect transaction has already rolled back, so no lease row remains.
-- A newer in-flight lease (refresh_owner set) is left alone.
CREATE OR REPLACE FUNCTION app.defer_notification_badge_collect(
  p_organization_id uuid,
  p_user_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF app.current_user_id() IS DISTINCT FROM p_user_id
     OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE THEN
    RETURN;
  END IF;
  UPDATE public.notification_attention_badge_snapshots
  SET refresh_owner = NULL,
      refresh_until = NULL,
      last_error_at = now(),
      consecutive_failures = consecutive_failures + 1,
      next_retry_at = now() + least(
        interval '15 minutes',
        make_interval(secs => (30 * power(2, consecutive_failures))::int)
      )
  WHERE organization_id = p_organization_id
    AND user_id = p_user_id
    AND refresh_owner IS NULL
    AND (next_retry_at IS NULL OR next_retry_at <= now());
END;
$fn$;

CREATE OR REPLACE FUNCTION app.release_notification_badge_lease(
  p_organization_id uuid,
  p_user_id uuid,
  p_generation bigint
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF app.current_user_id() IS DISTINCT FROM p_user_id
     OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE THEN
    RETURN;
  END IF;
  UPDATE public.notification_attention_badge_snapshots
  SET refresh_owner = NULL,
      refresh_until = NULL
  WHERE organization_id = p_organization_id
    AND user_id = p_user_id
    AND refresh_owner = p_user_id
    AND generation = p_generation;
END;
$fn$;

CREATE OR REPLACE FUNCTION app.notification_badge_visible_cc_items(
  p_organization_id uuid,
  p_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  row_items jsonb;
  row_until timestamptz;
  row_fingerprint text;
  row_scope text;
  live_scope text;
  live_fingerprint text;
  employee_user boolean;
BEGIN
  IF app.current_user_id() IS DISTINCT FROM p_user_id
     OR coalesce(app.is_org_member(p_organization_id), false) IS NOT TRUE THEN
    RETURN '[]'::jsonb;
  END IF;
  SELECT stored.cc_items, snap.valid_until, snap.permission_fingerprint, coalesce(snap.access_scope, '')
  INTO row_items, row_until, row_fingerprint, row_scope
  FROM public.notification_attention_badge_snapshots snap
  LEFT JOIN public.notification_badge_stored_items stored
    ON stored.organization_id = snap.organization_id
   AND stored.user_id = snap.user_id
  WHERE snap.organization_id = p_organization_id
    AND snap.user_id = p_user_id;
  IF row_until IS NULL OR row_until <= now() THEN
    RETURN '[]'::jsonb;
  END IF;
  SELECT
    coalesce((
      SELECT s.value->>'mode'
      FROM public.organization_settings s
      WHERE s.organization_id = p_organization_id
        AND s.key = 'project_access_mode'
    ), 'selected')
    || '|' ||
    coalesce((
      SELECT string_agg(g.project_id::text || ':' || g.access_level, ',' ORDER BY g.project_id)
      FROM public.project_access_grants g
      WHERE g.organization_id = p_organization_id
        AND g.user_id = p_user_id
    ), '')
    || '|' ||
    coalesce((
      SELECT string_agg(pm.project_id::text || ':' || pmc.capability, ',' ORDER BY pm.project_id, pmc.capability)
      FROM public.project_members pm
      JOIN public.project_member_capabilities pmc
        ON pmc.member_id = pm.id
       AND pmc.organization_id = pm.organization_id
      WHERE pm.organization_id = p_organization_id
        AND pm.user_id = p_user_id
        AND pm.status = 'active'
    ), '')
  INTO live_scope;
  IF row_scope IS DISTINCT FROM live_scope THEN
    RETURN '[]'::jsonb;
  END IF;
  SELECT EXISTS (
    SELECT 1
    FROM public.role_assignments ra
    JOIN public.roles r ON r.id = ra.role_id
    JOIN public.employee_app_accounts account
      ON account.organization_id = ra.organization_id
     AND account.user_id = ra.user_id
     AND account.status = 'active'
    WHERE ra.organization_id = p_organization_id
      AND ra.user_id = p_user_id
      AND ra.project_id IS NULL
      AND r.key = 'employee'
  ) INTO employee_user;
  IF employee_user THEN
    SELECT coalesce(string_agg(DISTINCT key, E'\n' ORDER BY key), '')
    INTO live_fingerprint
    FROM (
      SELECT 'attendance.self'::text AS key
      UNION
      SELECT 'notifications.read'::text
      UNION
      SELECT g.permission_key
      FROM public.employee_permission_grants g
      JOIN public.employee_app_accounts account
        ON account.organization_id = g.organization_id
       AND account.employee_id = g.employee_id
      WHERE account.organization_id = p_organization_id
        AND account.user_id = p_user_id
        AND account.status = 'active'
        AND g.granted
    ) keys;
  ELSE
    SELECT coalesce(string_agg(DISTINCT rp.permission_key, E'\n' ORDER BY rp.permission_key), '')
    INTO live_fingerprint
    FROM public.role_assignments ra
    JOIN public.role_permissions rp ON rp.role_id = ra.role_id
    WHERE ra.organization_id = p_organization_id
      AND ra.user_id = p_user_id
      AND ra.project_id IS NULL;
  END IF;
  IF coalesce(row_fingerprint, '') IS DISTINCT FROM coalesce(live_fingerprint, '') THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce(row_items, '[]'::jsonb);
END;
$fn$;

REVOKE ALL ON FUNCTION app.notification_badge_live_access_scope(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.notification_badge_live_fingerprint(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.notification_badge_family_readable(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.notification_badge_collect_required(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.guard_notification_badge_snapshot() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.claim_notification_badge_refresh(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.extend_notification_badge_lease(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.write_notification_badge_refresh(uuid, uuid, bigint, jsonb, integer, integer, jsonb, text, text, jsonb, timestamptz, jsonb, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.fail_notification_badge_refresh(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.release_notification_badge_lease(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.defer_notification_badge_collect(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.notification_badge_visible_cc_items(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app.notification_badge_live_access_scope(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION app.notification_badge_live_fingerprint(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION app.claim_notification_badge_refresh(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION app.extend_notification_badge_lease(uuid, uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION app.write_notification_badge_refresh(uuid, uuid, bigint, jsonb, integer, integer, jsonb, text, text, jsonb, timestamptz, jsonb, integer) TO service_role;
GRANT EXECUTE ON FUNCTION app.fail_notification_badge_refresh(uuid, uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION app.release_notification_badge_lease(uuid, uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION app.defer_notification_badge_collect(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION app.notification_badge_visible_cc_items(uuid, uuid) TO authenticated, service_role;

-- A table-level SELECT grant cannot be withdrawn for one column, so cc_items on the
-- snapshot stays empty. The items themselves are in notification_badge_stored_items.
REVOKE ALL ON FUNCTION app.bump_notification_badge_watermark_worker(uuid, text) FROM authenticated;
