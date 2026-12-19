-- 0228: FORCE RLS on takeoff_library_meanings (0227 enabled RLS without FORCE).
-- PREPARED ONLY — Owner applies after review. Purely additive; no policy/grant changes.
--
-- PURPOSE: migrations.test.ts requires every public heap table with organization_id to have
-- ENABLE + FORCE row level security. 0227 created takeoff_library_meanings with ENABLE only.
--
-- DATA MUTATION: none
-- SCHEMA MUTATION: relforcerowsecurity only

ALTER TABLE public.takeoff_library_meanings FORCE ROW LEVEL SECURITY;
