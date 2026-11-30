-- Additive correction of 0220 takeoff_approvals_insert_guard.
-- geometryHash is geometric identity. It is not proof that a detection used the office library.
-- Restore still requires a matching library_snapshot row when the detection actually used the library.
-- Does not rewrite 0220. Does not apply 0221.

CREATE OR REPLACE FUNCTION app.takeoff_approvals_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, app
AS $fn$
BEGIN
  IF NEW.restore_complete THEN
    -- lines must be an array. '{}' and '{"lines":{}}' are not a restorable BOQ.
    -- An empty lines array is valid (approved BOQ with zero lines).
    IF jsonb_typeof(NEW.boq_json) IS DISTINCT FROM 'object'
       OR jsonb_typeof(NEW.boq_json->'lines') IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.library_snapshot) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.catalog_snapshot) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.detections_snapshot) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.approval_edits_json) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.linear_snapshot) IS DISTINCT FROM 'array'
       OR jsonb_typeof(NEW.rule_set_snapshot) IS DISTINCT FROM 'object'
       OR jsonb_typeof(NEW.engine_versions) IS DISTINCT FROM 'object'
       OR jsonb_typeof(NEW.template_snapshot) IS DISTINCT FROM 'object'
       OR jsonb_typeof(NEW.file_versions_json) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'restore_complete approval requires populated snapshot columns'
        USING ERRCODE = '23514';
    END IF;

    -- Keys freezeApprovedBoq reads via boqLineSchema. Optional fields
    -- (originalLabel, identitySource, symbolCount, excluded) are not required.
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.boq_json->'lines') AS line
      WHERE jsonb_typeof(line) IS DISTINCT FROM 'object'
         OR NOT (
           line ? 'key' AND line ? 'typeKey' AND line ? 'label' AND line ? 'category'
           AND line ? 'lineKind' AND line ? 'unit' AND line ? 'quantity'
           AND line ? 'floor' AND line ? 'areaId' AND line ? 'ruleId'
           AND line ? 'detectionIds' AND line ? 'breakdown' AND line ? 'verified'
         )
         OR jsonb_typeof(line->'key') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'label') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'category') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'lineKind') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'unit') IS DISTINCT FROM 'string'
         OR jsonb_typeof(line->'quantity') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'verified') IS DISTINCT FROM 'boolean'
         OR jsonb_typeof(line->'typeKey') NOT IN ('string', 'null')
         OR jsonb_typeof(line->'floor') NOT IN ('string', 'null')
         OR jsonb_typeof(line->'areaId') NOT IN ('string', 'null')
         OR jsonb_typeof(line->'ruleId') NOT IN ('string', 'null')
         OR jsonb_typeof(line->'detectionIds') IS DISTINCT FROM 'array'
         OR jsonb_typeof(line->'breakdown') IS DISTINCT FROM 'object'
         OR jsonb_typeof(line->'breakdown'->'high') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'medium') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'low') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'unclassified') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'userAdded') IS DISTINCT FROM 'number'
         OR jsonb_typeof(line->'breakdown'->'userConfirmed') IS DISTINCT FROM 'number'
    ) THEN
      RAISE EXCEPTION 'restore_complete approval line is missing keys required to restore the BOQ'
        USING ERRCODE = '23514';
    END IF;

    -- approveAnalysisUseCase stores block detections whose id appears on a BOQ line.
    -- Length lines cite linear run ids and are checked against linear_snapshot below,
    -- so a length-only BOQ may keep detections_snapshot empty.
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.boq_json->'lines') AS line
      CROSS JOIN LATERAL jsonb_array_elements_text(line->'detectionIds') AS det(detection_id)
      WHERE COALESCE(line->>'lineKind', '') IS DISTINCT FROM 'length'
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(NEW.detections_snapshot) AS snap
          WHERE snap->>'id' = det.detection_id
        )
    ) THEN
      RAISE EXCEPTION 'restore_complete approval detections_snapshot is missing a BOQ detection id'
        USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.boq_json->'lines') AS line
      CROSS JOIN LATERAL jsonb_array_elements_text(line->'detectionIds') AS det(detection_id)
      WHERE line->>'lineKind' = 'length'
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(NEW.linear_snapshot) AS snap
          WHERE snap->>'id' = det.detection_id
        )
    ) THEN
      RAISE EXCEPTION 'restore_complete approval linear_snapshot is missing a BOQ length id'
        USING ERRCODE = '23514';
    END IF;

    -- Rule-set identity actually used (approveAnalysisUseCase stores view.ruleSet).
    -- Empty {} is not enough. Compare text forms so a non-numeric version cannot cast-crash.
    IF COALESCE(NEW.rule_set_snapshot->>'id', '') = ''
       OR NEW.rule_set_snapshot->>'version' IS NULL
       OR NEW.rule_set_snapshot->>'version' IS DISTINCT FROM NEW.rule_set_version::text THEN
      RAISE EXCEPTION 'restore_complete approval rule_set_snapshot must include the used rule-set id and version'
        USING ERRCODE = '23514';
    END IF;

    -- {} means no office template was applied, even when BOQ lines exist.
    -- A present chapters value must be an array. A present id must be non-empty text.
    -- Any other non-empty object is not a used template version.
    IF NEW.template_snapshot <> '{}'::jsonb THEN
      IF NEW.template_snapshot ? 'chapters'
         AND jsonb_typeof(NEW.template_snapshot->'chapters') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'restore_complete approval template_snapshot chapters must be a restorable array'
          USING ERRCODE = '23514';
      END IF;
      IF NEW.template_snapshot ? 'id'
         AND (
           jsonb_typeof(NEW.template_snapshot->'id') IS DISTINCT FROM 'string'
           OR btrim(NEW.template_snapshot->>'id') = ''
         ) THEN
        RAISE EXCEPTION 'restore_complete approval template_snapshot id is not restorable'
          USING ERRCODE = '23514';
      END IF;
      IF NOT (
           NEW.template_snapshot ? 'chapters'
           AND jsonb_typeof(NEW.template_snapshot->'chapters') = 'array'
         )
         AND NOT (
           NEW.template_snapshot ? 'id'
           AND jsonb_typeof(NEW.template_snapshot->'id') = 'string'
           AND btrim(NEW.template_snapshot->>'id') <> ''
         ) THEN
        RAISE EXCEPTION 'restore_complete approval template_snapshot must be empty when no office template was used'
          USING ERRCODE = '23514';
      END IF;
    END IF;

    -- Catalog types that were used on the BOQ. Unclassified (null typeKey) needs no catalog row.
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.boq_json->'lines') AS line
      WHERE jsonb_typeof(line->'typeKey') = 'string'
        AND COALESCE(line->>'typeKey', '') <> ''
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(NEW.catalog_snapshot) AS cat
          WHERE cat->>'key' = line->>'typeKey'
        )
    ) THEN
      RAISE EXCEPTION 'restore_complete approval catalog_snapshot is missing a used typeKey'
        USING ERRCODE = '23514';
    END IF;

    -- Library snapshot is required only when a detection actually used the office library.
    -- geometryHash alone is geometric identity and does not imply library use.
    -- Empty library_snapshot remains valid when no detection used the library.
    -- An explicit libraryEntryId must match that snapshot row id. Hash/signature
    -- are fallbacks only when the detection has no libraryEntryId.
    -- The matching snapshot row must carry the library version that was used.
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.detections_snapshot) AS det
      WHERE (
          det->>'classifiedBy' = 'library'
          OR det->>'identitySource' = 'library'
          OR NULLIF(btrim(det->>'libraryEntryId'), '') IS NOT NULL
        )
        AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(NEW.library_snapshot) AS lib
          WHERE jsonb_typeof(lib->'version') = 'number'
            AND (
              (
                NULLIF(btrim(det->>'libraryEntryId'), '') IS NOT NULL
                AND NULLIF(btrim(lib->>'id'), '') IS NOT NULL
                AND lib->>'id' = det->>'libraryEntryId'
              )
              OR (
                NULLIF(btrim(det->>'libraryEntryId'), '') IS NULL
                AND (
                  (
                    NULLIF(btrim(det->>'geometryHash'), '') IS NOT NULL
                    AND (
                      lib->>'geometryHash' = det->>'geometryHash'
                      OR COALESCE(lib->'template'->>'geometryHash', '') = det->>'geometryHash'
                    )
                  )
                  OR (
                    NULLIF(btrim(det->>'signature'), '') IS NOT NULL
                    AND lib->>'signature' = det->>'signature'
                  )
                )
              )
            )
        )
    ) THEN
      RAISE EXCEPTION 'restore_complete approval library_snapshot is missing the library row used by a detection'
        USING ERRCODE = '23514';
    END IF;

    IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.library_snapshot) AS lib)
       AND COALESCE(NEW.library_version_fingerprint, '') = '' THEN
      RAISE EXCEPTION 'restore_complete approval library_version_fingerprint must identify the used library snapshot'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;
