# Product DS performance evidence

Playwright-based measurements against the **local acceptance app** (`NEXT_PUBLIC_ENABLED_DS=1`, typically port **3010**). These numbers are **product-side** vitals — not a substitute for lab Lighthouse runs in `docs/design/systems-lab/delivery/perf-runs/`.

## Prerequisites

1. Local server with DS enabled (see `docs/implementation/fp5-local-test-instructions.md`).
2. `BASE_URL` reachable (default `http://127.0.0.1:3010`).
3. **Financials (`/he-IL/financials`)** — authenticated owner session:
   - Run `npx playwright test --project=setup-owner` once, or
   - Set `PLAYWRIGHT_STORAGE_STATE` to a valid Playwright storage JSON.
4. Default storage path when present: `tests/e2e/.auth/owner.json`.

## Run

```bash
node scripts/ds-product-perf.mjs
```

PowerShell:

```powershell
$env:BASE_URL = 'http://127.0.0.1:3010'
$env:PERF_ROUNDS = '3'   # optional; lab uses 5
node scripts/ds-product-perf.mjs
```

Marketing-only (no auth):

```powershell
$env:PERF_MODE = 'marketing'
node scripts/ds-product-perf.mjs
```

Financials-only (requires storage state):

```powershell
$env:PERF_MODE = 'financials'
$env:PLAYWRIGHT_STORAGE_STATE = 'tests/e2e/.auth/owner.json'
node scripts/ds-product-perf.mjs
```

## Output

- Timestamped: `product-ds-perf-<iso>.json`
- Rolling pointer: `latest.json`

Both live in this directory.

## What is measured

| Signal | Method |
|--------|--------|
| LCP, CLS, FCP | `PerformanceObserver` (in-page, buffered) |
| Navigation timing | `performance.getEntriesByType('navigation')` |
| `/theme/ds/` requests | Network listener + resource timing |
| Three / WebGL chunks | URL match (`three`, `ds-motion-accent`, etc.) |
| Heap | `performance.memory.usedJSHeapSize` before/after **10** DS switches (cookie + navigation per switch) |

## Budgets (lab — not loosened)

Recorded even when over budget.

| Metric | Rule |
|--------|------|
| LCP | `max(median Off LCP, 2500) + 150` ms per design |
| CLS | ≤ `0.1` |
| DS=off | Zero `/theme/ds/` and zero Three-related requests (marketing smoke) |
| Heap | Δ &lt; 64 MiB after 10 switches when memory API exists |

Reference: `docs/design/systems-lab/delivery/PHASE-4-CLOSING.md`, `docs/design/systems-lab/dossier/PERF.md`.

## Auth note

Unauthenticated runs still produce **marketing** samples and isolation checks. Financials samples are **skipped** with a reason in JSON when storage state is missing or stale. Full FP5 financials perf requires the Playwright owner harness — not manual cookie-only navigation to protected routes.

## Lighthouse

This script does **not** claim Lighthouse parity (Windows EPERM risk documented in lab). Optional future `LIGHTHOUSE=1` could be added; product acceptance uses Playwright vitals here.