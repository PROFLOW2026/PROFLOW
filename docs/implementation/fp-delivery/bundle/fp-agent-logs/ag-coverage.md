# AG-MASTER — product coverage model (FP0–FP4)

**Agent:** AG-MASTER (coverage integrator)  
**Date:** 2026-12-05  
**Deliverable:** `docs/implementation/fp-coverage-product.json`  
**Lab matrix (unchanged):** `docs/design/systems-lab/mapping/coverage-abc.json`

## Purpose

Honest product coverage for the EXLFY design-system rollout: how **449** `page.tsx` routes participate in Design A/B/C **without** maintaining three copies of each page.

## Page inventory (disk)

| Surface | Count | Notes |
|--------|------:|-------|
| Owner app `(app)` | 265 | `AppShell` + `DesignProductFrame` |
| Employee | 109 | includes 2 public auth pages |
| Contractor | 50 | includes 4 auth pages; portal uses `contractor` shell |
| Auth (locale-level) | 9 | `(auth)/*`, onboarding, setup, supplier RFQ |
| Other | 8 | marketing, legal, demo, live, portal stubs |
| Dev harness | 8 | `excluded-dev` |
| **Total** | **449** | Matches `coverage-abc.json` `productRows` |

Auth and marketing routes in the “other” and surface trees are **not** a fourth app fork — they use the same token and region conventions with layout-level `data-pf-region` where `DesignProductFrame` is not mounted.

## Coverage is not three page forks

Legacy **V9 / V10** optional structural templates (when `data-pf-ds=off`) still sit beside the live page body. The **FP ABC ship path** is:

1. **One route, one React tree** per URL.
2. **Shell** — `data-pf-shell="app" | "employee" | "contractor"` on the signed-in chrome root; DS language CSS restyles nav, density, and shell rhythm.
3. **Tokens** — `html[data-pf-ds=a|b|c]` plus `var(--pf-*)` on primitives (`data-pf-primitive`, `data-pf-slot`, `data-pf-block` from FP2).
4. **Region** — `data-pf-region` for language CSS scoping:
   - Signed-in: **automatic** on `DesignProductFrame` via `dsRegionFromPathname(pathname)` (`src/shared/theme/ds/ds-region-from-path.ts`).
   - Public / pre-session: explicit wrappers and layouts (AG-MKT-AUTH log).
5. **Block hooks (optional deepening)** — tables, KPI grids, field toolbars, `data-pf-engine-island` around CAD/takeoff math (FP3/FP4). Improves targeting; **not** a second coverage dimension for “page exists in product.”

When DS is on, V9/V10 family landmarks stay unmounted; the frame still emits `data-pf-region` for CSS and matrix accounting (`design-product-frame.tsx`).

## `statusImplementation` (product truth)

| Value | Meaning |
|-------|---------|
| `product-covered` | `abcScope=full-chrome` and shell + tokens + region inheritance (auto frame or public layout). |
| `lab-sample` | Row tied to a **lab representative screen** in `coverage-abc.json` — lab `abc.covered` only; **not** product ship sign-off. |
| `excluded-dev` | `/dev/*` harness — out of product chrome matrix. |
| `pending` | No usable render tree (e.g. portal stubs → `notFound()`), or missing structural wiring. |

### Recommended rollup (FP0–FP4 honest)

| Status | Count |
|--------|------:|
| `product-covered` | 410 |
| `lab-sample` | 28 |
| `excluded-dev` | 8 |
| `pending` | 3 |

The lab matrix file still stores **413 pending / 0 product-covered** until a sync job patches rows. This integrator file is the authoritative **product** rollup for the wave.

**Pending (3):** `/portal`, `/portal/customer`, `/portal/vendor` — disabled stubs.

## Known gaps (do not over-claim)

- **FP1 public** — master status: marketing/auth polish incomplete; structural regions added by AG-MKT-AUTH but not “done.”
- **FP3 owner blocks** — module-level `data-pf-block` on a subset of finance/projects; most owner routes rely on frame region + shared primitives only.
- **FP5** — `acceptanceTests.productShip` is `not-run` on every matrix row. **Do not** state that product Playwright E2E passed. Lab recorded **67** Playwright tests in the systems lab only.
- **FP5 DS unit gate** — **85/85** passed (`tests/unit/theme` + `fp2-primitive-attrs`); that is not product E2E.

## Relation to `coverage-abc.json`

| Field | Lab matrix | Product file |
|-------|------------|--------------|
| `abc.a/b/c` | Lab representative coverage | Unchanged |
| `labScreen` | Systems lab screen id | Unchanged |
| `statusImplementation` | Still mostly `pending` | Rollup + guidance in `fp-coverage-product.json` |

## Agent inputs merged

- `EXLFY-FP-MASTER-STATUS.md` — wave PARTIAL boundaries
- `ag-mkt-auth.md` — public regions and title blocks
- `ag-primitives.md` — FP2 primitive wiring
- `ag-finance-projects.md` — FP3 block hooks (owner modules)
- `ag-field.md` — FP4 field/live chrome
- `ag-ds-ac.md` — DS A/C structural CSS depth
- `MASTER-WAVE-JOURNAL.md` — auto region + unit test pass

## Files created

- `docs/implementation/fp-coverage-product.json`
- `docs/implementation/fp-agent-logs/ag-coverage.md` (this log)