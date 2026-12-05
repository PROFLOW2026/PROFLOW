# AG-EVIDENCE — FP5 product-real DS artifacts

**Date:** 2025-12-05  
**Owns:** `scripts/ds-product-evidence.mjs`, `docs/implementation/fp-delivery/product-evidence/`

## Run

```powershell
$env:BASE_URL='http://127.0.0.1:3010'
node scripts/ds-product-evidence.mjs
```

Video-only refresh (after stills exist):

```powershell
$env:EVIDENCE_SKIP_STILLS='1'
node scripts/ds-product-evidence.mjs
```

**Target:** local dev `http://127.0.0.1:3010` with `NEXT_PUBLIC_ENABLED_DS=1`.  
**Cookies only:** `pf-ui-ds`, `pf-ui-theme`, `pf-ui-design` (no Production writes).

## Deliverables

| Artifact | Path |
|----------|------|
| Manifest | `docs/implementation/fp-delivery/product-evidence/manifest.json` |
| Screenshots | `docs/implementation/fp-delivery/product-evidence/screenshots/` |
| Videos | `docs/implementation/fp-delivery/product-evidence/videos/` |

## Captured (this run)

- **Public desktop + mobile subset:** `/he-IL`, `/he-IL/sign-in` × DS `off/a/b/c` × light/dark × 1440; mobile 390×844 for off-light, a-light, c-dark.
- **Design axis (marketing):** `pf-ui-design` = `current`, `v9`, `v10` (all reachable via `data-pf-design`).
- **Authenticated (partial):** `/he-IL/financials` full desktop matrix — **session in `tests/e2e/.auth/owner.json` still valid for financials on 3010 only.**

## Gaps (honest)

| Route / scenario | Status |
|------------------|--------|
| `/he-IL/today` | **Not captured** — `owner.json` session redirects to sign-in on 3010 |
| `/he-IL/projects` | **Not captured** — same redirect |
| DS picker video on projects | **Not captured** — projects requires fresh sign-in on 3010; `owner@e2e.test` seed login failed on this server |
| Fallback video | `videos/ds-cookie-marketing-roundtrip.webm` — cookie-driven Off→A→B→C→Off on `/he-IL?fp5=ds-evidence` |

**Remediation for authed stills + picker video:** sign in on 3010 with a real local owner account, save `storageState` to `tests/e2e/.auth/owner.json` (or set `PLAYWRIGHT_STORAGE_STATE`), re-run script.

## Script source

Mirrors e2e spec `tests/e2e/authenticated/ds-product-evidence.spec.ts` but runs standalone (like `scripts/ds-product-perf.mjs`) for delivery pack reuse without Playwright project wiring.