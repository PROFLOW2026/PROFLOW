# AG-FINANCE + AG-PROJECTS — FP3 block hooks

**Agent:** AG-FINANCE + AG-PROJECTS (markers)  
**Date:** 2026-12-05  
**Scope:** Block-level `data-pf-block` / `data-pf-slot` on shared owner finance + projects module chrome (no money math, permissions, or SQL).

## Pattern applied

- Tables / row lists: `data-pf-block="table"` wrapper (`min-w-0 max-w-full`).
- KPI / metric grids: `data-pf-slot="kpi-grid"` + `data-pf-block="metrics"` (or `MainAppSummaryGrid` children with `data-pf-slot="kpi-card"`).
- Section titles: `data-pf-block="title"`.
- Explicit page regions where `MainAppPage` lacked override: `data-pf-region="finance"` | `"today"` | existing `"projects"`.

## Files touched (31)

### `src/modules/financials/ui/`

1. `business-profitability-view.tsx`
2. `reports-analytics-view.tsx`
3. `cash-paid-breakdown-view.tsx`
4. `recognized-cost-breakdown-view.tsx`
5. `home-dashboard-monthly-ledger.tsx`
6. `home-dashboard-owner-view.tsx`
7. `report-metric-tile.tsx`
8. `management-analytics-view.tsx`
9. `cash-running-position-view.tsx`
10. `dashboard-attention-cards.tsx`

### `src/modules/projects/ui/`

11. `project-360-summary.tsx`
12. `project-setup-checklist.tsx`

### `src/modules/expenses/ui/`

13. `project-expenses-panel.tsx`
14. `expenses-org-list-page.tsx`
15. `expenses-org-detail-page.tsx`

### `src/modules/billing/ui/`

16. `payment-history-panel.tsx`
17. `project-billing-panel.tsx`
18. `unallocated-receipts-panel.tsx`

### `src/modules/billing-plan/ui/`

19. `billing-plan-summary-cards.tsx`
20. `billing-plan-lines-editor.tsx`
21. `billing-cycle-workspace.tsx`
22. `billing-plan-status-strip.tsx`

### `src/modules/documents/ui/`

23. `document-folders-panel.tsx`

### Owner `(app)` page wrappers

24. `src/app/[locale]/(app)/today/page.tsx`
25. `src/app/[locale]/(app)/financials/overview/page.tsx`
26. `src/app/[locale]/(app)/financials/business-profitability/page.tsx`
27. `src/app/[locale]/(app)/financials/overview/cash-paid/page.tsx`
28. `src/app/[locale]/(app)/financials/overview/recognized/page.tsx`
29. `src/app/[locale]/(app)/expenses/new/page.tsx`
30. `src/app/[locale]/(app)/expenses/received/page.tsx`

### This log

31. `docs/implementation/fp-agent-logs/ag-finance-projects.md`

## Notes

- Pre-existing hooks in `financials-overview-view`, `cash-flow-*`, billing list/detail, and `expenses-org-list-view` were left unchanged.
- `projects/page.tsx` already had `data-pf-region="projects"` and desktop table `data-pf-block="table"`.