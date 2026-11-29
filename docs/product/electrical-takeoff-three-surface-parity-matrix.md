# Electrical takeoff — three-surface parity matrix

Same UI and `TakeoffClientApi` on main app, employee app, and contractor portal. Capabilities from `domain/permissions.ts` only.

| Action | Main | Employee | Contractor | Gate |
|--------|------|----------|------------|------|
| Open takeoff workspace | yes | yes | yes | `takeoff.view` / `ext.takeoff.view` + project scope |
| Upload plans (chunked) | yes | yes | yes | `takeoff.manage` / `ext.takeoff.manage` |
| Run analysis | yes | yes | yes | `takeoff.manage` |
| Edit detections / BOQ | yes | yes | yes | `takeoff.manage`; blocked when `approved` |
| Approve | yes | yes | yes | `takeoff.approve` |
| Manage symbol library | yes | yes | yes | `takeoff.library.manage` |
| Manage org accessory catalog | yes | yes | yes | `takeoff.library.manage` / `ext.takeoff.library.manage` |
| Export xlsx/pdf | yes | yes | yes | `takeoff.view` |
| Pick a plan from organization project storage | yes | yes | no (T1) | Internal: org storage configured + persistent analysis. Contractor: no raw folder read grant. |
| View full XREF paths in analysis UI | yes | yes | no (X1) | External analysis view strips `path` (`takeoff-analysis-xref-view.ts`) |

No capability reduction by `employeeApp` / `external` alone.

## Intentional, documented limitations (permission or essential need)

1. **T1 — Contractor raw project-cloud pick.** Same essential need as infra matrix limit 1: a contractor holds no read grant on raw project folders. `loadPermissionFacts` forces `canPickFromProjectCloud: false` for `kind: 'external'`. Uploads still land in organization storage through the chunked contractor route.
2. **T2 — Vendor-tagged analyses.** When `vendorId` is set, only the creating principal may access that analysis. Office analyses (`vendorId` null) stay visible to any contractor whose grant covers the project with `ext.takeoff.view`.
3. **T3 — Employee editor grantability.** `takeoff.*` keys exist in the org catalog and the employee hub already gates the takeoff card on `takeoff.view`. They are not yet listed in `EMPLOYEE_PERMISSION_EDITOR_GROUPS`, so an owner cannot assign them from that panel until a follow-up adds the group. Once granted (or held on a non-employee internal role), the shared resolver treats employee and owner the same.
4. **X1 — Contractor XREF path redaction.** Contractors see block/file names and load state, not host paths. See infra matrix X1.

Contractor portal pages open takeoff on `ext.takeoff.view` covering the project (`contractorHasTakeoffProjectView`). Document view/upload is not a substitute.