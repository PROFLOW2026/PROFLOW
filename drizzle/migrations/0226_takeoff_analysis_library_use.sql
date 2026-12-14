-- 0226_takeoff_analysis_library_use.sql
-- PREPARED ONLY. Do not execute until the Owner approves this file separately.
-- SCHEMA MUTATION: one boolean on takeoff_analyses.
-- DATA MUTATION: none. Existing rows default to false (do not load a library).
-- No change to approvals, detections, edits, library rows, or quantities.

ALTER TABLE public.takeoff_analyses
  ADD COLUMN IF NOT EXISTS use_library boolean NOT NULL DEFAULT false;
