# Restore point before Production 0222 — 2026-11-30

Taken immediately before applying `0222_takeoff_approval_library_use` on Production project `rnjeggpsjchayprygkcw` (eu-west-1).

## Live Production at capture

| Piece | Value |
|---|---|
| App alias | `https://proflow-two-bice.vercel.app` |
| Deployment ID | `dpl_sUZZgU3LVtRRhBB1Wo3MU8xw4R8A` |
| Git HEAD (local / origin/main) | `d002d74ff714a7803216a851df671feaa11d2eda` |
| Previous deploy | `dpl_CWzU4Zsjp24fnL9cqVAYdXXc4T3d` (`653d4c05`) |
| Worker container | `exlfy-takeoff-worker` image `exlfy-takeoff-worker:prod` |
| Worker healthz workerBuild | `653d4c05bf02cc494fc6837ba319dd245993111e` |
| Worker protocol | 1 |
| Drizzle latest | 0220 (`0220_takeoff_boq_templates`) |
| Supabase migrations latest | `0220_takeoff_boq_templates` |
| 0221 | not journaled, not applied |
| takeoff_approvals | 2 rows, 0 `restore_complete` |

## Database restore

- Live guard body: `guard-before-0222.sql` (pg_get_functiondef at capture).
- Rollback of 0222 only: `CREATE OR REPLACE` that file. Do not rewrite applied 0220.
- PITR: restore to a time **before** `2026-11-30T07:55:00Z` (UTC) via Supabase dashboard. Do not use this as a data-delete path.
- Prior capture: `.deploy-linux/db-restore-2026-11-29/` + PITR before `2026-11-29T16:48:04Z`.

## Applied after this capture

- `0222_takeoff_approval_library_use` applied 2026-11-30T07:53:01Z (Supabase `schema_migrations`).
- Drizzle ledger row `created_at=1796112000000` hash `aa8a593d5197c4d78b93354511b94c9bb8e643818f6e4fa931e519f4c2e18725`.
- 0221 remains off-journal and not applied.

## Storage (unchanged)

Production does **not** set `TAKEOFF_PERSISTENT_STORAGE_PORT` or `TAKEOFF_FORCE_EPHEMERAL`.
Org-cloud credentials remain (Microsoft / Google / Dropbox). `SUPABASE_STORAGE_BUCKET` remains.
Isolated StoragePort path stays opt-in (`TAKEOFF_PERSISTENT_STORAGE_PORT=1`) and is not enabled here.
