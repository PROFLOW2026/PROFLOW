# AG-SETTINGS + AG-PEOPLE — FP3 chrome hooks

**Agent:** AG-SETTINGS + AG-PEOPLE  
**Date:** 2026-12-05  
**Scope:** Settings hub + owner workforce display wrappers. No permission, SQL, or behavior changes.

## Hooks

- Settings: `data-pf-region="settings"`, sidebar/content slots, hub grid/cards, `table` / `title` blocks on list-heavy panels.
- Workforce: `data-pf-region="people"` on owner `MainAppPage`s; sub-nav under `WorkforcePeopleViewRoot`; table/KPI/title hooks in display wrappers.

## Files changed (43)

### Settings

- `src/app/[locale]/(app)/settings/settings-shell.tsx`
- `src/app/[locale]/(app)/settings/settings-hub-page.tsx`
- `src/app/[locale]/(app)/settings/settings-nav-shell.tsx`
- `src/app/[locale]/(app)/settings/people/people-panel.tsx`
- `src/app/[locale]/(app)/settings/people/project-access-panel.tsx`
- `src/app/[locale]/(app)/settings/tax/tax-panel.tsx`
- `src/app/[locale]/(app)/settings/custom-fields/custom-fields-panel.tsx`
- `src/app/[locale]/(app)/settings/api/api-panel.tsx`
- `src/app/[locale]/(app)/settings/portal/portal-panel.tsx`
- `src/app/[locale]/(app)/settings/labels/labels-panel.tsx`
- `src/app/[locale]/(app)/settings/stages/stages-panel.tsx`
- `src/app/[locale]/(app)/settings/project-templates/project-templates-panel.tsx`
- `src/app/[locale]/(app)/settings/task-templates/task-templates-panel.tsx`
- `src/app/[locale]/(app)/settings/project-task-templates/project-task-templates-panel.tsx`
- `src/app/[locale]/(app)/settings/business/company-details-form.tsx`
- `src/app/[locale]/(app)/settings/business/business-profile-preset-form.tsx`
- `src/app/[locale]/(app)/settings/business/legal-identity-form.tsx`
- `src/app/[locale]/(app)/settings/branding/branding-panel.tsx`
- `src/app/[locale]/(app)/settings/app/page.tsx`

### Workforce pages

- `src/app/[locale]/(app)/workforce/page.tsx`
- `src/app/[locale]/(app)/workforce/employees/page.tsx`
- `src/app/[locale]/(app)/workforce/employees/new/page.tsx`
- `src/app/[locale]/(app)/workforce/employees/[employeeId]/page.tsx`
- `src/app/[locale]/(app)/workforce/time/page.tsx`
- `src/app/[locale]/(app)/workforce/time/new/page.tsx`
- `src/app/[locale]/(app)/workforce/time/approvals/page.tsx`
- `src/app/[locale]/(app)/workforce/timesheets/page.tsx`
- `src/app/[locale]/(app)/workforce/timesheets/[timesheetId]/page.tsx`
- `src/app/[locale]/(app)/workforce/attendance/page.tsx`
- `src/app/[locale]/(app)/workforce/attendance/monthly/page.tsx`
- `src/app/[locale]/(app)/workforce/attendance/reports/page.tsx`
- `src/app/[locale]/(app)/workforce/reports/monthly/page.tsx`

### Workforce UI

- `src/modules/workforce/ui/workforce-sub-nav.tsx`
- `src/modules/workforce/ui/employer-cost-overview.tsx`
- `src/modules/workforce/ui/rate-history-table.tsx`
- `src/modules/workforce/ui/employee-compensation-summary.tsx`
- `src/modules/workforce/ui/employee-projects-panel.tsx`
- `src/modules/workforce/ui/employee-period-summary.tsx`
- `src/modules/workforce/ui/monthly-employer-cost-review.tsx`
- `src/modules/workforce/ui/attendance-manual-entry-form.tsx`
- `src/modules/workforce/ui/attendance-day-detail-panel.tsx`
- `src/modules/workforce/ui/project-team-roster.tsx`

### Docs

- `docs/implementation/fp-agent-logs/ag-settings-people.md`
