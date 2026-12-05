# AG-CRITIQUE — FP6 independent critique log

**Date:** 2026-12-05  
**Role:** Read-mostly reviewer (Design A/B/C vs Current/V9/V10)  
**Full report:** [`docs/implementation/fp6-independent-critique.md`](../fp6-independent-critique.md)

## Method

- Read `src/shared/theme/ds/**`, `design-product-frame.tsx`, `theme-boot-script.tsx`, shell picker mounts, agent logs, `fp-coverage-product.json`, `ds-rollback.md`.
- Re-ran unit gate: **85/85 passed** (`tests/unit/theme`, `fp2-primitive-attrs`) after MASTER closed STR-1/STR-2.
- Did **not** run product Playwright, Windows production build, or field devices.
- Lab Phase 4 (67 Playwright) cited only as lab baseline — not product E2E.

## Verdict (short)

| Item | Result |
|------|--------|
| **Blockers** | **0** |
| Four-axis precedence | Sound; DS subordinates V9/V10 *structural* chrome when on |
| Lazy DS sheet / flag off | Sound |
| A/B/C structural delta | Real (nav modes, slots); B lacks structural unit test; C `layers` nav attr unused in CSS |
| Separate pickers | Theme/design in `ThemeSwitcher`; DS in `DsPicker` (owner + flag) |
| Engine islands | Not targeted by DS CSS |
| Three-surface chrome | Frame + nav hooks on app/employee/contractor; DS picker owner-only |
| Local product ship | **Conditional GO** (manual QA + flag on locally) |
| Production | **Not ready** (flag off, no FP5 E2E) |

## HIGH gaps for MASTER

1. Product Playwright / matrix `productShip` not run.
2. Windows `next build` not validated this wave.
3. Physical / field INP not measured.

## Files written

- `docs/implementation/fp6-independent-critique.md` (canonical)
- `docs/implementation/fp-agent-logs/ag-critique.md` (this log)