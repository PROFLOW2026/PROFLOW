-- 0221_takeoff_library_unique_cutover.reverse.sql
-- PREPARED. Not journaled. Do not apply without separate Owner SQL approval.
--
-- Restores takeoff_planner_symbol_library_uq after an applied 0221 cutover,
-- only when no two rows (including retired) collide on the legacy key.
-- If collisions exist, reverse is blocked until they are resolved by hand.
-- Snapshots on takeoff_approvals are never deleted by this reverse.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.takeoff_planner_symbol_library
    GROUP BY organization_id, planner_key, signature_kind, signature
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      '0221 reverse blocked: legacy unique cannot be restored while duplicate (org, planner_key, signature_kind, signature) rows exist'
      USING ERRCODE = '23505';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS takeoff_planner_symbol_library_uq
  ON public.takeoff_planner_symbol_library (
    organization_id,
    planner_key,
    signature_kind,
    signature
  );
