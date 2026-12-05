# AG-PERF — product DS performance harness

**Date:** 2025-12-05  
**Owns:** `scripts/ds-product-perf.mjs`, `docs/implementation/fp-delivery/product-evidence/perf/`

## Deliverable

- **`scripts/ds-product-perf.mjs`** — standalone Node script using Playwright Chromium (dependency already in repo).
- Writes JSON under `docs/implementation/fp-delivery/product-evidence/perf/` (`product-ds-perf-*.json`, `latest.json`).
- Protocol doc: `docs/implementation/fp-delivery/product-evidence/perf/README.md`.

## Run (acceptance server on 3010)

```bash
node scripts/ds-product-perf.mjs
```

```powershell
$env:BASE_URL='http://127.0.0.1:3010'
node scripts/ds-product-perf.mjs
```

With financials rounds + auth:

```powershell
npx playwright test --project=setup-owner
$env:PERF_ROUNDS='3'
$env:PLAYWRIGHT_STORAGE_STATE='tests/e2e/.auth/owner.json'
node scripts/ds-product-perf.mjs
```

## Scope

| Route | Auth | DS cookies |
|-------|------|------------|
| `/he-IL/financials` | Owner storage state | `off`, `a`, `b`, `c` × `PERF_ROUNDS` |
| `/he-IL` (marketing) | None | `off`, `c` (Three/WebGL isolation) |

Heap probe: 10 DS switches via cookie + navigation (same `pf-ui-ds` cookie the product uses) on financials when authed, else marketing.

## Budgets

Same as lab (`PHASE-4-CLOSING.md`): LCP `max(median Off, 2500)+150`, CLS ≤ 0.1, DS=off no `/theme/ds/` or Three fetch, heap Δ &lt; 64 MiB.

## Smoke (2025-12-05)

Marketing-only run against `http://127.0.0.1:3010`: DS=off isolation **pass** (no `/theme/ds/`, no Three); DS=c requested theme DS + Three chunks. Output: `docs/implementation/fp-delivery/product-evidence/perf/latest.json`.

## Out of scope (this wave)

- No deploy, no engine changes, no Production `ENABLED_DS`.
- Lighthouse CLI not wired (lab EPERM / not Playwright-equivalent).
- Full financials samples require fresh `setup-owner` storage on 3010.

## Gaps

- Physical device / real mobile network — not covered.
- `PERF_ROUNDS` default `1`; lab financials protocol uses 5 — increase via env for closer parity.
- Stale `owner.json` → financials block skipped; message in JSON.