# EXLFY FP0–FP6 — FINAL MASTER REPORT (local acceptance)

**Generated:** 2026-12-05T03:00+02  
**Scope:** Product acceptance reopen after Owner rejected Conditional GO.  
**Production flag / SQL / push / deploy:** not performed.

## Verdict

| Gate | Result |
| --- | --- |
| Typecheck (`NODE_OPTIONS=8192`) | **PASS** |
| Theme + DS unit gates | **PASS** (proxy matcher + theme suites) |
| Product Playwright DS suites | **PASS 19/19** |
| Product screenshots / videos | **PASS** (103 PNG + 3 WebM under `fp-delivery/product-evidence/`) |
| Product perf (real app :3010) | **PASS isolation DS=off**; CLS within ceiling; sheet count=1 for Design C |
| Windows `next build` | **FAIL** (webpack crash / memory) |
| Linux local build (`linux-prebuilt.ps1 -LocalBuild`) | **BUILT** — deploy not run |
| FP6 full ship / Production enable | **NOT DONE** — stop before Production upload per Owner |

**FP5:** product verification **green** for the registered DS Playwright suites after fixing `/theme/ds` serving.  
**FP6:** **not complete** — remaining Owner screen families (BOQ, takeoff engines chrome, infra live, plan viewer, project overview) still lack full six-design interactionVerified; `acceptanceVerified=0`; `productCoveredOrVerified=0`.

## Root cause that blocked brand tokens

`src/proxy.ts` locale matcher rewrote `/theme/ds/{a,b,c}` into an HTML 404. Stylesheet links received HTML → tokens never applied → brand stayed classic `#0f766e`.

**Fix:** exclude `theme` from the proxy matcher; treat `theme` as a public asset root in `bare-path.ts`.

## Other product fixes

- Removed SSR body `<link data-pf-ds-sheet>` (hydrate duplicated the sheet when boot moved it to `<head>`).
- `applyDsToDocument` / boot dedupe + re-append sheet to end of `<head>`.
- Windows Hyper-V excluded ports 55xxx → harness uses `E2E_DATABASE_PORT=15432`, `E2E_AUTH_PORT=15321`.
- `E2E_USE_NEXT_DEV` + `NEXT_DIST_DIR=.next-e2e-ds` for local product E2E without a Windows production artifact.
- Auth / marketing / charts / field / infra overlay depth CSS landed under `html[data-pf-ds]`.

## Evidence paths

- Playwright log: `docs/implementation/fp-delivery/playwright-ds-product.log`
- Screenshots / videos: `docs/implementation/fp-delivery/product-evidence/`
- Perf JSON: `docs/implementation/fp-delivery/product-evidence/perf/`
- Coverage (honest tiers): `docs/implementation/fp-coverage-product.json`
- Live status: `docs/implementation/EXLFY-FP-MASTER-STATUS.md`
- Delivery ZIP: `docs/implementation/fp-delivery/exlfy-fp-delivery.zip`

## Honest coverage

| Tier | Count |
| --- | ---: |
| shellTokenInherited | 437 |
| designHooksPresent | 114 |
| interactionVerified (families) | 12 |
| acceptanceVerified | 0 |
| productCoveredOrVerified | **0** |

## Stop line

Local build + product tests completed to the Owner stop line **before Production upload**. Do not enable `NEXT_PUBLIC_ENABLED_DS` in Production without a separate Owner decision after reviewing this pack.
