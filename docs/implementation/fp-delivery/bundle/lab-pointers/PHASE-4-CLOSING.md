# Phase 4 lab — closing report

Date: 2026-12-04. Scope: `docs/design/systems-lab` only. Product `src/` was not edited. No SQL, no push, no deploy. FP has not started.

This file is the current record for one code version: the build measured at **2026-12-04T20:36:53Z**, the Playwright run that followed the last CSS fix, and the screenshots captured at 20:38Z and 20:39Z.

## What is true now

| Item | Result |
|---|---|
| Design choice before first paint | `?ds=` is read into the first settings and into `data-pf-ds` in `index.html` before paint |
| Cold A/B/C financials | Does not request `legacy-screens` |
| Off | Requests legacy only. No design CSS, no Three |
| Financials discovery | The design stylesheet and the financials chunk are started before the render-blocking font stylesheet |
| State Off → A → B → C → Off | Sort, row, plan panel, layer, settings draft, B inner scroll, filter, dialog, form draft |
| Drift | Live gate exit 0, `delivery/drift-check.json` ok, extended surfaces gated. Negative test fails the six planted surfaces |
| Playwright | **67 passed**, 0 failed. Dev project plus the preview lazy-CSS test |
| Accessibility | Keyboard trap and focus return, labeled settings, phone names, financials contrast at least 4.5:1, four locales |
| WebGL | `renderer.render` is counted. Median gap 16.6 ms on 31 gaps (range 15.9–63.6). Loop stops off-screen and resumes. Reduced motion paints one frame. Heap did not grow across design switches. See below |
| Lighthouse financials | **Pass.** Five samples each. Budget 3914.21 ms. No sample dropped |
| Gate | Independent re-score, then a correction of the three rows that were still open. Final: A 13 pass, B 13 pass, C 13 pass |
| FP | Not started. The plan is `dossier/MASTER-EXECUTION.md` |

## Performance

Protocol, fixed before the run: five rounds, order Off then A then B then C, `/screen/financials?ds=` only, vite preview `:4175`, Lighthouse default mobile simulation, no gzip, JSON on stdout. Budget = max(median Off LCP, 2500) + 150. CLS ceiling 0.1.

Off median is **3764.21 ms**. Budget is **3914.21 ms**.

| Design | Samples (ms) | Median | Range | Headroom |
|---|---|---:|---|---:|
| Off | 3770.39, 3763.75, 3764.59, 3762.44, 3764.21 | 3764.21 | 3762.44–3770.39 | 150.00 |
| A | 3770.67, 3762.67, 3781.69, 3769.40, 3766.08 | 3769.40 | 3762.67–3781.69 | 144.81 |
| B | 3789.75, 3785.11, 3787.66, 3786.46, 3785.49 | 3786.46 | 3785.11–3789.75 | 127.75 |
| C | 3765.68, 3763.27, 3763.28, 3763.59, 3763.24 | 3763.28 | 3763.24–3765.68 | 150.93 |

CLS is 0.00010 (Off, A, C) and 0.00007 (B). All 20 runs have status `measured`.

The shared index is **348,316 bytes**. On financials C the LCP node is the chart caption «נתוני הדגמה בלבד». Render delay on the first C sample is 3308.60 ms of 3765.68 ms. That is the same floor as Off: the shell script and the Google font stylesheet. Design C does not add a separate gap.

Marketing C, WebGL off: LCP 4694.09, CLS 0.00010, TBT 9.5. Marketing C, WebGL on: LCP 4849.47, CLS 0.00010, TBT 138.5. The static massing paints first. Three.js (704,691 bytes) loads only when WebGL and motion are on, and only on marketing. TBT is not INP.

Event Timing on a local unthrottled click of financials C reported the click events at the **16 ms** reporting floor. That is one interaction sample. Field INP was not collected. The 20:02Z run (one A sample 1.9 ms over, C 148 ms over, marketing WebGL on at 8.82 s) is history.

## WebGL

Conditions: Playwright Chromium, no CPU or network throttle, marketing hero in view, pixel ratio 1, shadows and transmission off. The counter increments only inside `renderer.render`.

| Check | Result |
|---|---|
| Median gap | 16.6 ms over 31 rendered frames (about 60 FPS). Min 15.9 ms. One gap was 63.6 ms |
| 50 FPS target | Met on the median. The target is the median, not every frame |
| Off-screen | The loop does not schedule another frame. The test requires a zero increase after the element leaves the viewport |
| Resume | Returning the hero to view increases the render count |
| Dispose | Geometries, materials, and the WebGL context are released. After A/C/B/C/A the disposed count is at least 3 and the loop is not running |
| Reduced motion | One `renderer.render`, then stop |
| Heap | `usedJSHeapSize` did not grow by 64 MB across those switches. A direct sample stayed at 17.1 MB |
| Work screens | Three is imported only from Design C marketing |

## Design re-score

Independent critic [gate re-score](7137b531-b651-4960-b206-a6bbe103eb1f) opened all 39 gate URLs. First table: A 11 pass / 1 weak / 1 fail, B 12 / 1 / 0, C 13 / 0 / 0. The open rows were A progress-invoice (old 125,000 certificate), A infra (a pane still labeled waiting), and B project-list (chart title said remaining while the series was contract).

Those three were corrected and reopened. The correction section marks all three **pass**. Final gate: **A 13, B 13, C 13, no weak, no fail.** The earlier tables in `audits/design-quality-independent.md` are history and were not rewritten.

Money that the pass rows agree on: 124.50 × 680.00 = 84,660.00 at 45% = 38,097.00; 1 × 28,400.00 at 100%; 2,840 × 62.00 = 176,080.00 at 32% = 56,345.60; period 122,842.60; retention 6,142.13; payable 116,700.47; previous 312,400.00; cumulative 435,242.60. מגדל הים remains contract 1,250,000, billed 520,000, collected 390,000, remaining 331,400. Multi-trade stays not shipped. Other takeoff trades stay chrome.

## Tests

| Check | Result |
|---|---|
| `tsc --noEmit` | pass, including the production build that Playwright's preview server ran |
| `vite build` | pass. Index 348 KB. Three.js is its own chunk |
| Playwright | 67 / 67. Includes a11y, isolation, state, chunk isolation, locales, overflow, WebGL frames, Event Timing, and the preview lazy-CSS test |
| Drift negative | pass. Planted failures: flags, layouts, modules, overlays, permissions, routeFiles |
| Drift live | pass. `ok: true`, 0 failures, extended gate on |
| Performance | the five-sample table above |
| WebGL | the table above |

## Evidence

Screenshots were replaced in place after the last code fix. Counts did not grow.

| Set | Count | Captured |
|---|---:|---|
| Matrix `delivery/screenshots` | 90 | 2026-12-04T20:38:14Z |
| Frames `delivery/screenshots/frames` | 234 | 2026-12-04T20:39:16Z |
| Videos | `ds-roundtrip`, `state-complex-dialog` | same pass |

## 23 deliverables

Lab status. Product implementation is FP and has not started.

| # | Item | Status |
|---|---|---|
| 1 | State of product | done |
| 2 | Screen and component mapping | done |
| 3 | Coverage matrix | done as the lab plan. Applying it to product pages is an FP acceptance check |
| 4 | Three language specs | done |
| 5 | Three component libraries | done for the lab primitives and the 30 screens. Exhaustive product component states are an FP check |
| 6 | Representative screens | done. Gate 39/39 pass after the correction |
| 7 | Comparison gallery | done for A/B/C in the lab. Current/V9/V10 stills and a product Perf HUD were not run; they are FP |
| 8 | Isolation architecture | done. Not reopened |
| 9 | Picker spec | done. Owner-only behind `ENABLED_DS` is proposed, not applied |
| 10 | Preservation plan | done |
| 11 | MASTER plan | done. FP execution not started |
| 12 | Agent roster | done as a specification |
| 13 | File ownership | done as a specification |
| 14 | Wave plan | done. FP0–FP6 not started |
| 15 | Test plan | done |
| 16 | Performance numbers | done. This run passes the original budget |
| 17 | A11y, mobile, four locales | done in the lab (Playwright). Physical devices were not used |
| 18 | Future `src` file list | done. None of those files were created |
| 19 | Risks | done |
| 20 | Rollback | done (`pf-ui-ds=off`) |
| 21 | Acceptance criteria | done as the lab checklist. Product acceptance is FP |
| 22 | Independent critique | done. Final gate is the correction section |
| 23 | One execution plan | done. No open architecture decision |

## Stop

The lab closure round is complete. Full product build (FP0 in `src/`) waits for a separate Owner approval.
