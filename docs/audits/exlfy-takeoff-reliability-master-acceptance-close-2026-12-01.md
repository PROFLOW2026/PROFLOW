# EXLFY takeoff reliability — closing MASTER (acceptance gaps)

Date: 2026-12-01  
Scope: close the five remaining product-acceptance gaps of the approved plan. No new engine, wave, or performance work. No Push, Deploy, SQL, 0221, FAST PATH, Production Worker replace, or full auto-approve.

Isolated surfaces used: Next `127.0.0.1:3100` (`.next-exlfy-isolated-real`), Worker `exlfy-takeoff-worker-isolated` **8766** (`isolated-test`). Production Worker **8765** `workerBuild=53a115b8…` was only health-checked, not replaced.

---

## 1. Full identity comparison — PASS

Compared **raw Worker `/v1/jobs` results**, not the review DTO.

Evidence:

- `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/3643-raw-host-only.json`
- `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/3643-raw-with-xref.json`
- `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/3643-raw-identity-geom-compare.json` (`pass: true`)

Rematch key: `blockName|geometryHash|sheetKey|x|y` (prod image has no `sourceHandle`).

| Field | Result |
|---|---|
| Core identity (block, geometryHash, x/y/w/h, sheet, type, classifiedBy, legend) | **1117 shared, 0 mismatches** |
| sourceHandle / sourceHandlePath | Host-only writes INSERT handles; shipped prod image has none — **not an XREF-drop effect** |
| candidateSheetKeys | With-XREF overview/IEC steal (F0+IEC). Host-only keeps a single owning sheet |
| Linears (instances) | Host **388**, with-XREF **716**. Unique rematch `onlyHost === 0`, shared 168, extra 118 on IEC |
| Professional exceptions | Host `sheet_unassigned` **193** vs with-XREF **1687**. Host warnings add `boq_host_file_only`. With-XREF adds `possible_duplicate` (display copies) |

Counts 1717 vs 1713 are **not** the same instances. Shared-by-geometry is 1117 (`onlyHost` 598, `onlyXref` 596). Remainder is IEC/M2 ownership remapping after dropping XREF processing. Extra with-XREF linears are display copies; BOQ must not ingest them.

---

## 2. Viewer backgrounds + reopen — PASS

Host-only upload. XREF bytes stay in the client `rows` / `indexedFiles`. No new storage. No XREF re-upload to the BOQ worker.

Playwright `tests/e2e/authenticated/exlfy-boq-ui-acceptance.spec.ts` against isolated Next 3100:

| Step | Result |
|---|---|
| Open BOQ after folder attach (host + vtk-100 + vtk-103) | Plan ready, 12 sheets |
| vtk files remain in the local index | `vtkAttached: 1` (vtk-103 listed) |
| Switch sheets | Model vs F0 captured |
| Focus mark | `focusPoint: true` |
| Navigate away (`/he-IL`) and back | Reattach notice, then review restored |
| Browser refresh | Same notice + existing `sessionStorage` pointer |
| Close review and reopen in the active session | `closeReopen: true` |
| Classifications / quantities | Server session kept; re-pick does `adoptRows({ keepReview: true })` |

Hebrew re-pick copy (existing mechanism):

> כדי להציג את התוכנית והרקעים, בחרו שוב את אותה תיקייה. הסיווגים, העריכות והכמויות נשמרו.

WASM `data-background` on this 3643 host was `none`: the architecture geometry is in the **host DWG** (visible on F0/Model). The architecture-mode select appears only when the WASM scene lists XREF objects. vtk files were attached locally and used as the viewer index; they were not sent to the BOQ worker.

---

## 3. BOQ UI after host-only — PASS

Live workspace, not the tools-home screenshots from earlier waves. Chromium was installed in this isolated test env (`playwright chromium v1234`).

Evidence JSON: `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/ui-boq-acceptance.json`

| Check | Evidence |
|---|---|
| current desktop | `ui-boq-current-desktop.png` |
| current mobile | `ui-boq-current-mobile.png` (tools chrome + attached files; workspace is below the 390px fold) |
| V9 desktop / mobile | `ui-boq-v9-desktop.png`, `ui-boq-v9-mobile.png` |
| V10 desktop / mobile | `ui-boq-v10-desktop.png`, `ui-boq-v10-mobile.png` |
| Plan + sheets | 12 sheet options, F0 and Model captured |
| Marker + contextual focus | `ui-boq-focus.png`, `focusPoint: true` |
| Glyphs | 83 |
| Group navigation | `groupNav: true` on tab בקרה |
| Guided review | `ui-boq-guided-review.png`; progress **«נבדקו 0 מתוך 83 קבוצות סמלים»** |
| WASM unavailable in practice | abort `/pf-cad/external/wasm/**` → banner **«המציג אינו זמין»** (`ui-boq-wasm-unavailable.png`) |
| Hebrew progress | status line «נותרו 83 קבוצות סמלים לבדיקה» |
| Horizontal scroll | `overflowXDesktop: false`, `overflowXMobile: false` |

Playwright: **1 passed (3.0m)**.

---

## 4. Controlled DWG E2E — PASS

Host-only Next session on 3643-EL.dwg. Unclassified rows excluded (not GT, not 592 professional classifications).

Evidence:

- `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/dwg-e2e-export.json`
- `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/dwg-e2e.xlsx` (10472 bytes)
- `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/dwg-e2e.pdf` (`%PDF`, 11936 bytes)

| Gate | Value |
|---|---|
| Family classification | `comm.phone` — measured 18 → quantity **36** |
| Infrastructure classification | `linear.tray` / layer `S EL TRAY` |
| Verified scale | `scaleVerified: true` after `set_scale` |
| Length edit | **12.5** m on `layout:F0#L3` |
| Floor | **קומה 2** on the BOQ line and sheets |
| Multiplier | **2** (18 × 2 = 36) |
| Save / reopen | same session review |
| Manual approve | `unclassified: 0`, `needsReview: 0`, `planReviewConfirmed: true` |

Excel content checked with ExcelJS:

- Summary: «נקודה לטלפון חוץ | … | 36»
- Summary: «פס צבירה | conduit_tray | מ"א | 12.5»
- By floor: «קומה 2 | נקודה לטלפון חוץ | 36»
- By floor: «קומה 2 | פס צבירה | 12.5»

PDF is a valid ReportLab `%PDF-1.3` with quantity **36** in the content streams. Length 12.5 is CID-encoded (not ASCII `12.5` in the inflated stream). Quantity and floor are in Excel in clear text.

---

## 5. Real regression — PASS

`tests/integration/electrical-takeoff/exlfy-acceptance-regression-isolated.test.ts` on isolated Postgres `projectflow_exlfy_w5`.

**6 passed** (29.86s). First Path A approval `352bca2d-…` was listed and not rewritten (`qtyChanged: 0`).

| Case | Result |
|---|---|
| Open old Path A analysis | status approved, PIR classification kept, edits kept |
| Export old approval | xlsx 10364 bytes, pdf `%PDF` |
| Consultant library DWG-only | PIR `verificationStatus: verified`, signature `block:pir`, geometryHash kept |
| Identify/classify from library | `classifiedBy: library`, stamped `libraryEntryId` |
| Explicit merge | `pairing=[]` automatic; one explicit PDF↔DWG pair recorded |
| 0222 library-use approve | new project only; first Path A approval still listed |
| Regular project 3643 DWG on 8766 | **1717 detections, 388 linears**, `isolated-test` ≠ prod `53a115b8…` |

Expired external session was not used as a compatibility test.

---

## 6. Final tests (six-wave changes)

| Check | Ran | Result |
|---|---|---|
| `npx tsc --noEmit -p .` | yes | **PASS** (exit 0) |
| eslint on touched TS/TSX | yes | **PASS** after unused-import fix |
| Vitest focused (host-only-boq, review-view, linear-lengths, takeoff-host, sheet-assignment-approval) | yes (prior close session) | **25 + 4 = 29 passed** |
| Pytest `takeoff-worker/tests/dwg/test_boq_host_only_xref.py` | yes | **2 passed** |
| Integration W5 regression | yes | **6 passed** |
| Playwright BOQ UI | yes | **1 passed** |
| Production build on Windows | **not run** | Blocked by `.cursor/rules/production-deployment.mdc` / `AGENTS.md`. Linux/Docker prebuilt is the deploy artifact. |

---

## 7. Release readiness

**Local acceptance of the five gaps: closed.**

Ready for Owner review of a later commit/push. This session did **not** push, deploy, run SQL, touch Production, replace Worker 8765, or classify 592 marks.

Known leftover, not a new wave:

- WASM architecture-mode toggle stays hidden when `scene.report.xrefs` is empty; 3643 host still draws architecture itself.
- Windows Production `next build` / `vercel build` remains forbidden here.

---

## Excel / PDF files checked

- `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/dwg-e2e.xlsx`
- `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/dwg-e2e.pdf`
- Path A old approval export (xlsx + `%PDF`) via W5 integration, not written as named files beyond `regression-01-old-analysis.json`

---

## UI evidence (current)

All under `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/`:

- `ui-boq-current-desktop.png`
- `ui-boq-current-mobile.png`
- `ui-boq-v9-desktop.png` / `ui-boq-v9-mobile.png`
- `ui-boq-v10-desktop.png` / `ui-boq-v10-mobile.png`
- `ui-boq-sheet-switch.png`
- `ui-boq-focus.png`
- `ui-boq-guided-review.png`
- `ui-boq-wasm-unavailable.png`
- `ui-boq-acceptance.json`

---

## Files changed (uncommitted six-wave takeoff tree)

Tracked `git diff --stat`: **65 files, +1270 / −1058**. Includes worker host-only BOQ, Next dispatch/review, viewer reopen, locales, and matching unit tests. Not listed here: unrelated untracked `.cursor/`, `.next-exlfy-isolated-real/`, older audits.

Acceptance-closure additions (untracked, this close):

- `scripts/isolated/compare-3643-raw-identities.mjs`
- `scripts/isolated/rematch-3643-raw-identities.mjs`
- `scripts/isolated/prove-dwg-e2e-export.mjs`
- `tests/e2e/authenticated/exlfy-boq-ui-acceptance.spec.ts`
- `tests/integration/electrical-takeoff/exlfy-acceptance-regression-isolated.test.ts`
- `tests/unit/electrical-takeoff/domain/host-only-boq.test.ts`
- `tests/unit/electrical-takeoff/domain/sheet-assignment-approval.test.ts`
- `takeoff-worker/tests/dwg/test_boq_host_only_xref.py`
- `playwright.config.ts` (tracked; added this spec to `testMatch`)
- `docs/audits/exlfy-takeoff-reliability-master-acceptance-close-2026-12-01.md`
- `docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30/` (identity, UI, Excel/PDF, regression JSON)

No commit. No push. No deploy.
