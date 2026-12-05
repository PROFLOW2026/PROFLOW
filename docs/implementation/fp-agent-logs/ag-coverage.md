# AG-COVERAGE — honest product tiers (FP0–FP6)

**Agent:** AG-COVERAGE  
**Date:** 2026-12-05 (rescan)  
**Deliverable:** `docs/implementation/fp-coverage-product.json`  
**Lab matrix (unchanged):** `docs/design/systems-lab/mapping/coverage-abc.json`  
**Rescan script (local):** `.scratch/fp-coverage-rescan.mjs`

## Contradiction resolved (Owner 2026-12-05)

**Prior state (AG-MASTER):** `fp-coverage-product.json` recommended **410** rows as `product-covered` because each full-chrome route inherited **shell + tokens + `data-pf-region`** (mostly via `DesignProductFrame` / `dsRegionFromPathname`). That equated structural inheritance with product ship.

**Owner rejection:** Do **not** mark pages `verified` or `product-covered` for **`data-pf-region` alone** (including the automatic frame region).

**Resolution:** Four honest tiers before FP5/FP6; `productCoveredOrVerified` stays **0**.

## Tier definitions

| Tier | Meaning |
|------|---------|
| `shellTokenInherited` | DS shell + token axis when flag on; includes **auto** `data-pf-region` on `DesignProductFrame` — **platform only**. |
| `designHooksPresent` | Page `data-pf-block` / `data-pf-slot`, **co-located `screen.tsx`**, and/or FP3/FP4 module path heuristics — **not** verification. |
| `regionOnlyPageMarker` | Page or colocated screen sets `data-pf-region` without block/slot/module depth — **not** ship evidence. |
| `frameOnlyInherited` | Shell/tokens + auto frame region only. |
| `interactionVerified` | Product Playwright passed for **scoped families** — **12** after 19/19 DS suites (not full 449). |
| `acceptanceVerified` | Full ABC acceptance on product — **0** until FP6. |
| `excludedDev` | `/dev/*` — **8** routes. |
| `pending` | Disabled stubs — **4** (3× portal + owner `settings/portal`). |
| `labSample` | **28** lab representatives — not product ship. |

### designHooksPresent evidence split (114 routes)

| Evidence kind | Count | Notes |
|---------------|------:|-------|
| Page `data-pf-block` / `data-pf-slot` | 17 | Strongest structural hook on route file |
| Co-located `screen.tsx` block/slot | 8 | Owner project workspace re-exports (36 total `screen.tsx`; 29 still no block/slot) |
| Path module heuristic only | 89 | settings/workforce/financials/today/expenses/billing/takeoff/infrastructure/plans — **no** block/slot on page or screen |

## Rollup totals (449 pages)

| Metric | Count |
|--------|------:|
| `shellTokenInherited` | 437 |
| `designHooksPresent` | 114 |
| `regionOnlyPageMarker` | 121 |
| `frameOnlyInherited` | 203 |
| `interactionVerified` | 12 (families; see JSON) |
| `acceptanceVerified` | 0 |
| `product-covered` / verified | **0** |
| `excludedDev` | 8 |
| `pending` | 4 |
| `labSample` | 28 |

## Non-page families (components + states)

| Bucket | Count |
|--------|------:|
| TSX files (excl. `page.tsx`) with block/slot | 172 |
| TSX files with region only (no block/slot) | 47 |
| `screen.tsx` total / with block/slot | 37 / 8 |
| Matrix rows with declared `screenStates` | 449 (9 state labels) |
| `interactionVerified` screen states | scoped families only (12); not all screen.tsx rows |

Shared module/panel hooks (settings panels, financial views, takeoff workspace, etc.) live here — they **do not** increment `interactionVerified` without product Playwright.

## Per surface

| Surface | shellToken | designHooks | regionOnly | frameOnly | pending |
|---------|----------:|------------:|-----------:|----------:|--------:|
| Owner app | 264 | 78 | 1 | 186 | 1 |
| Employee | 109 | 20 | 85 | 4 | 0 |
| Contractor | 50 | 12 | 32 | 6 | 0 |
| Auth (locale) | 9 | 4 | 1 | 4 | 0 |
| Other | 5 | 0 | 2 | 3 | 3 |
| Dev | 0 | 0 | 0 | 0 | 8 excluded |

## FP wave alignment (acceptance honesty)

| Wave | Code reality | Acceptance |
|------|----------------|------------|
| FP0–FP2 | Local platform/shell/primitives largely in repo | Local-complete; FP5 scoped green (12 families) |
| FP3 | 114 designHooks / 203 frame-only / 121 region-only | **PARTIAL** |
| FP4 | Engine family 15/24 designHooks; 8/37 `screen.tsx` with block/slot | **PARTIAL** |
| FP5 | Specs exist, **not-run** on product | **NOT_STARTED_PRODUCT** |
| FP6 | Prior conditional GO void | **REOPENED** |

## What Playwright must flip to `interactionVerified`

When these pass on the **real product** harness (`NEXT_PUBLIC_ENABLED_DS` set):

| Spec | Routes / families |
|------|-------------------|
| `ds-product-six-designs.spec.ts` | `/today`, `/financials`, `/projects`, `/expenses`, `/` (marketing), DS Off/A/B/C, legacy design cookie, dark mobile expenses |
| `ds-product-surfaces.spec.ts` | Owner shell `/today`, `/employee/login`, `/contractor/sign-in`, locale `/today` (he/en/ar/ru) |

**FP5 green** may set `interactionVerified` only for those **route families** (~dozen matrix rows), not all 114 `designHooksPresent` or 437 `shellTokenInherited` routes.

**FP6** still requires `acceptanceVerified`, perf, and evidence ZIP per family before `productCoveredOrVerified`.

## Still not claimed

- **85/85** DS unit tests — does not increment `interactionVerified`.
- **67** lab Playwright tests — systems lab only.
- **`acceptanceTests.productShip`** — `not-run` on all matrix rows.

## Files updated

- `docs/implementation/fp-coverage-product.json`
- `docs/implementation/fp-agent-logs/ag-coverage.md` (this log)
- `docs/implementation/EXLFY-FP-MASTER-STATUS.md` — FP3/FP4 evidence counts