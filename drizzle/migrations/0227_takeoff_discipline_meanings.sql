-- 0227_takeoff_discipline_meanings.sql
-- Owner approved 2026-12-15. Apply only through the Drizzle journal, in one
-- transaction. Do not run the index replacements as separate statements.
--
-- PURPOSE: store the chosen discipline on an analysis, and store a second
--          professional meaning on an existing library parent row.
-- SCHEMA MUTATION: additive columns, one child table, and two unique-index
--                  replacements (catalog active name, template version).
-- DATA MUTATION: existing rows receive discipline = 'electrical'.
--                No type_key, quantity, approval, or library parent is rewritten.
-- RISK: the unique-index replacement fails if two active catalog names or
--       two template versions would collide once discipline is part of the key.
--       Run the commented duplicate checks first. 0221 is not applied.
--       takeoff_planner_symbol_library_uq is not dropped.
--
-- Electrical jobs keep reading the parent type_key.
-- Another discipline reads only its own meaning row. No row means no match.

ALTER TABLE public.takeoff_analyses
  ADD COLUMN IF NOT EXISTS discipline text NOT NULL DEFAULT 'electrical';

ALTER TABLE public.takeoff_analyses
  DROP CONSTRAINT IF EXISTS takeoff_analyses_discipline_known;

ALTER TABLE public.takeoff_analyses
  ADD CONSTRAINT takeoff_analyses_discipline_known
  CHECK (discipline IN (
    'electrical', 'communications', 'security_elv', 'fire_detection',
    'fire_suppression', 'plumbing', 'hvac'
  ));

CREATE TABLE IF NOT EXISTS public.takeoff_library_meanings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id) ON DELETE CASCADE,
  library_entry_id uuid NOT NULL,
  discipline text NOT NULL,
  type_key text NOT NULL,
  verification_status text NOT NULL DEFAULT 'proposed',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT takeoff_library_meanings_discipline_known CHECK (discipline IN (
    'communications', 'security_elv', 'fire_detection',
    'fire_suppression', 'plumbing', 'hvac'
  )),
  CONSTRAINT takeoff_library_meanings_verification_known CHECK (
    verification_status IN ('unverified', 'proposed', 'verified')
  ),
  CONSTRAINT takeoff_library_meanings_entry_fk
    FOREIGN KEY (organization_id, library_entry_id)
    REFERENCES public.takeoff_planner_symbol_library (organization_id, id)
    ON DELETE CASCADE,
  CONSTRAINT takeoff_library_meanings_entry_discipline_uq
    UNIQUE (library_entry_id, discipline)
);

ALTER TABLE public.takeoff_library_meanings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS takeoff_library_meanings_select ON public.takeoff_library_meanings;
CREATE POLICY takeoff_library_meanings_select ON public.takeoff_library_meanings
  FOR SELECT TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.view')
  );

DROP POLICY IF EXISTS takeoff_library_meanings_write ON public.takeoff_library_meanings;
CREATE POLICY takeoff_library_meanings_write ON public.takeoff_library_meanings
  FOR ALL TO authenticated
  USING (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  )
  WITH CHECK (
    app.is_org_member(organization_id)
    AND app.has_org_permission(organization_id, 'takeoff.library.manage')
  );

DROP POLICY IF EXISTS takeoff_library_meanings_service ON public.takeoff_library_meanings;
CREATE POLICY takeoff_library_meanings_service ON public.takeoff_library_meanings
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.takeoff_library_meanings TO authenticated;
GRANT ALL ON public.takeoff_library_meanings TO service_role;

CREATE INDEX IF NOT EXISTS takeoff_library_meanings_org_idx
  ON public.takeoff_library_meanings (organization_id, library_entry_id);

-- One row per parent and discipline. Updating the communications meaning
-- cannot change the electrical parent type_key, and cannot change another
-- discipline's row. The parent unique index is not dropped.

ALTER TABLE public.takeoff_catalog_types
  ADD COLUMN IF NOT EXISTS discipline text NOT NULL DEFAULT 'electrical';

ALTER TABLE public.takeoff_catalog_types
  DROP CONSTRAINT IF EXISTS takeoff_catalog_types_discipline_known;
ALTER TABLE public.takeoff_catalog_types
  ADD CONSTRAINT takeoff_catalog_types_discipline_known
  CHECK (discipline IN (
    'electrical', 'communications', 'security_elv', 'fire_detection',
    'fire_suppression', 'plumbing', 'hvac'
  ));

ALTER TABLE public.takeoff_boq_templates
  ADD COLUMN IF NOT EXISTS discipline text NOT NULL DEFAULT 'electrical';

ALTER TABLE public.takeoff_boq_templates
  DROP CONSTRAINT IF EXISTS takeoff_boq_templates_discipline_known;
ALTER TABLE public.takeoff_boq_templates
  ADD CONSTRAINT takeoff_boq_templates_discipline_known
  CHECK (discipline IN (
    'electrical', 'communications', 'security_elv', 'fire_detection',
    'fire_suppression', 'plumbing', 'hvac'
  ));

ALTER TABLE public.takeoff_planner_symbol_library_aliases
  ADD COLUMN IF NOT EXISTS discipline text NOT NULL DEFAULT 'electrical';

ALTER TABLE public.takeoff_planner_symbol_library_aliases
  DROP CONSTRAINT IF EXISTS takeoff_library_aliases_discipline_known;
ALTER TABLE public.takeoff_planner_symbol_library_aliases
  ADD CONSTRAINT takeoff_library_aliases_discipline_known
  CHECK (discipline IN (
    'electrical', 'communications', 'security_elv', 'fire_detection',
    'fire_suppression', 'plumbing', 'hvac'
  ));

DROP INDEX IF EXISTS public.takeoff_planner_symbol_library_aliases_active_uq;
CREATE UNIQUE INDEX IF NOT EXISTS takeoff_planner_symbol_library_aliases_active_uq
  ON public.takeoff_planner_symbol_library_aliases (organization_id, office_id, discipline, alias_kind, alias_value)
  WHERE retired_at IS NULL;

ALTER TABLE public.takeoff_planner_symbol_library_history
  ADD COLUMN IF NOT EXISTS discipline text NOT NULL DEFAULT 'electrical';

ALTER TABLE public.takeoff_planner_symbol_library_history
  DROP CONSTRAINT IF EXISTS takeoff_library_history_discipline_known;
ALTER TABLE public.takeoff_planner_symbol_library_history
  ADD CONSTRAINT takeoff_library_history_discipline_known
  CHECK (discipline IN (
    'electrical', 'communications', 'security_elv', 'fire_detection',
    'fire_suppression', 'plumbing', 'hvac'
  ));

-- Duplicate check before replacing the active-name index:
-- SELECT organization_id, discipline, name_norm, count(*)
-- FROM public.takeoff_catalog_types
-- WHERE archived = false AND name_norm <> ''
-- GROUP BY 1, 2, 3 HAVING count(*) > 1;

DROP INDEX IF EXISTS public.takeoff_catalog_types_org_name_active_uq;
CREATE UNIQUE INDEX IF NOT EXISTS takeoff_catalog_types_org_discipline_name_active_uq
  ON public.takeoff_catalog_types (organization_id, discipline, name_norm)
  WHERE archived = false AND name_norm <> '';

DROP INDEX IF EXISTS public.takeoff_boq_templates_version_uq;
CREATE UNIQUE INDEX IF NOT EXISTS takeoff_boq_templates_version_uq
  ON public.takeoff_boq_templates (organization_id, office_id, discipline, name, version);
