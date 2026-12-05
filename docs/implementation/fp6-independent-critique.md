# FP5 / FP6 — Independent product acceptance critique

**Date:** 2026-12-05 (post-green refresh)  
**Role:** AG-CRITIQUE (integrated after Lead closed harness + `/theme` blockers)  
**Git HEAD (baseline):** `d18c3c4b` — working tree dirty with acceptance fixes  
**Authority:** `docs/implementation/EXLFY-FP-MASTER-STATUS.md`

**Supersedes:** The mid-wave FAIL revision that cited harness `EACCES` on 55440 and `interactionVerified=0`. That diagnosis was correct *at the time*; it is **obsolete** after the green product run and proxy fix.

---

## Recommendation (product acceptance)

| Wave | Product acceptance | Verdict |
|------|-------------------|---------|
| **FP5** (scoped product Playwright + gates) | **PASS (scoped)** | Product DS suites **19/19**; tsc PASS; Linux local build **BUILT** (no deploy) |
| **FP6** (full ship + Production) | **FAIL / NOT SHIPPED** | `acceptanceVerified=0`; `productCoveredOrVerified=0`; Production flag off; stop before upload |

**Overall:** Local pack is ready for Owner review. Do **not** mark FP6 complete or enable Production DS until remaining Owner screen families and acceptanceVerified close.

---

## Coverage tiers (honest)

Source: `docs/implementation/fp-coverage-product.json` (post-Playwright).

| Tier | Count | Meaning |
|------|------:|---------|
| shellTokenInherited | 437 | Platform only |
| designHooksPresent | 114 | Structural depth — not ship |
| interactionVerified | **12 families** | Scoped FP5 product Playwright only |
| acceptanceVerified | **0** | Full ABC + remaining screens — open |
| productCoveredOrVerified | **0** | Forbidden until acceptanceVerified |

Playwright green does **not** flip all 449 pages — only exercised families (today, financials, projects, expenses, marketing, auth surfaces, locales, theme axes, picker state).

---

## What closed the mid-wave blockers

| Prior blocker | Resolution |
|---------------|------------|
| Harness EACCES on 55xxx | `E2E_DATABASE_PORT=15432`, `E2E_AUTH_PORT=15321` (Hyper-V excluded ranges) |
| Brand stayed classic `#0f766e` | `src/proxy.ts` excluded `theme` — `/theme/ds/{a,b,c}` now `text/css` |
| Duplicate DS `<link>` | SSR body sheet removed; boot + `applyDsToDocument` own head sheet |
| Windows `next build` crash | Linux `scripts/deploy/linux-prebuilt.ps1 -LocalBuild` → **BUILT**, deploy not run |

Evidence: `docs/implementation/fp-delivery/playwright-ds-product.log` (`19 passed`), `linux-local-build.log` (`Result: BUILT`), brand probe `/theme/ds/a` → `#1e4d5c`.

---

## Remaining gaps (block FP6 / Production only)

1. **acceptanceVerified = 0** — BOQ, takeoff, infra live, plan viewer, project overview not fully six-design interactionVerified.
2. **89** `designHooksPresent` routes are path-heuristic only.
3. Field / physical INP not measured locally (document, do not fake PASS).
4. Production `NEXT_PUBLIC_ENABLED_DS` remains off by Owner policy.

---

## What must not happen

- Treat mid-wave FAIL critique or unit **85/85** as the final FP5 state.
- Mark FP6 complete while `acceptanceVerified=0`.
- Enable Production DS without separate Owner approval after this pack.

---

*Companion log: `docs/implementation/fp-agent-logs/ag-critique.md`.*
