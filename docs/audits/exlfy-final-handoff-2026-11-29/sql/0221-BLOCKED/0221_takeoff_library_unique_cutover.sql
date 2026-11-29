-- 0221_takeoff_library_unique_cutover.sql
-- PREPARED. NOT IN drizzle/migrations/meta/_journal.json.
-- Do not apply until the Owner explicitly approves THIS file after the gates below.
-- This file is the future drop of takeoff_planner_symbol_library_uq. 0218/0219/0220
-- must keep the legacy unique for dual-write compatibility.
--
-- ACTIVATION CONDITIONS (all required):
--   1. HEAD no longer upserts on (organization_id, planner_key, signature_kind, signature)
--      as the conflict target. App+worker write the new active-identity unique.
--   2. Every currently deployed application version and takeoff-worker version
--      already runs that new write path (not only git HEAD).
--   3. Compatibility tests (old reader + new writer, new reader + old writer during
--      the dual-unique window) have passed on isolated Postgres.
--   4. No two ACTIVE library rows share the legacy key:
--      (organization_id, planner_key, signature_kind, signature) WHERE retired_at IS NULL.
--   5. Separate Owner SQL approval for THIS file, given after review.
--
-- Until then: keep LEGACY_LIBRARY_UNIQUE_ACTIVE in application code.
-- Reverse SQL: 0221_takeoff_library_unique_cutover.reverse.sql

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.takeoff_planner_symbol_library
    WHERE retired_at IS NULL
    GROUP BY organization_id, planner_key, signature_kind, signature
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      '0221 cutover blocked: active duplicate rows still exist on takeoff_planner_symbol_library_uq'
      USING ERRCODE = '23505';
  END IF;
END $$;

DROP INDEX IF EXISTS public.takeoff_planner_symbol_library_uq;
