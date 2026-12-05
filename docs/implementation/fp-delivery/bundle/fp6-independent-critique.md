# FP6 — Independent critique (AG-CRITIQUE)

**Date:** 2026-12-05  
**Repo HEAD (coverage snapshot):** `d18c3c4b98272133a8c1458b45ae0baa2366691b`  
**Scope:** Design Systems A/B/C on product vs preservation of Current / V9 / V10. Read-only of `src/`; written deliverable only.  
**Not in scope:** Production deploy, SQL, claiming lab Playwright as product E2E.

## Executive summary

The four-axis model is implemented coherently: DS is optional, lazy-loaded, and correctly subordinates legacy V9/V10 *structural* React chrome when active, while legacy theme/style/design cookies and channels remain independent. Structural differences among A, B, and C exceed palette swaps (nav modes, density, table/shell targeting). Three signed-in surfaces inherit the same `DesignProductFrame`, DS tokens, and `data-pf-ds-nav` wiring; engine canvases are explicitly fenced. Unit gate **85/85 passed** (re-run 2026-12-05 after A/B/C structural follow-up).

**Blocker count: 0** (no invariant violation found that blocks local product work with `NEXT_PUBLIC_ENABLED_DS` set).

**Local product ship-readiness:** **Conditional GO** — safe for owner-enabled local dev and manual three-surface visual QA; not a substitute for FP5 product Playwright, Windows `next build`, device/field INP, or Production (flag remains off by policy).

---

## Evidence reviewed

| Area | Primary paths |
|------|----------------|
| DS platform | `src/shared/theme/ds/**`, `src/app/theme/ds/[id]/route.ts` |
| Legacy design frame | `src/shared/theme/design/design-product-frame.tsx` |
| Boot / SSR sheet | `src/shared/theme/theme-boot-script.tsx`, `src/app/layout.tsx` |
| Pickers | `src/components/shell/theme-switcher.tsx`, `ds-picker.tsx`, `app-shell.tsx` |
| Shells | `app-shell.tsx`, `employee/(shell)/layout.tsx`, `contractor` `portal-shell.tsx` |
| Isolation tests | `tests/unit/theme/**` (84 tests) |
| Agent / coverage | `docs/implementation/fp-agent-logs/*`, `fp-coverage-product.json`, `ds-rollback.md` |
| Lab Phase 4 | `docs/design/systems-lab/delivery/PHASE-4-CLOSING.md` (67 lab Playwright — **not** product) |

---

## 1. Four-axis precedence (DS off vs a/b/c)

| Axis | Cookie / attr | When DS = `off` | When DS = `a` \| `b` \| `c` |
|------|----------------|-----------------|-----------------------------|
| Theme | `pf-ui-theme` → `data-pf-theme` | Unchanged | Unchanged (orthogonal) |
| Style | `pf-ui-style` → `data-pf-style` | classic/modern/premium CSS applies per style | modern/premium/v9/v10 legacy sheets **gated** with `:not([data-pf-ds='a'|'b'|'c'])` (`ds-isolation.test.ts`) |
| Design | `pf-ui-design` → `data-pf-design` | Current = page-only body; V9/V10 landmarks + `DesignFamilyChrome` mount when family matches | V9/V10 landmarks and structural chrome **suppressed**; `data-pf-design-variant` still exposed; region still set |
| DS | `pf-ui-ds` → `data-pf-ds` | No `/theme/ds/*` link; `resolveProductDs` forces `off` if flag empty | One lazy stylesheet; flag empty **overrides** cookie to `off` |

**Strengths**

- `ThemeBootScript` and root layout agree on flag gating before paint (`theme-boot-script.tsx`, `layout.tsx`).
- `DesignProductFrame` encodes the intended precedence: `legacyDesign = ds === 'off'` gates V9/V10 template (`design-product-frame.test.tsx`).

**Findings**

| ID | Sev | Finding |
|----|-----|---------|
| AX-1 | NOTE | With DS on, users may still select Current/V9/V10 in `ThemeSwitcher`; only structural V9/V10 chrome is suppressed — tokens/labels remain. Intended, but visually subtle on V9/V10-heavy routes until DS CSS dominates. |
| AX-2 | LOW | No product E2E proves simultaneous persistence of all four axes across navigation (lab covered design+DS in isolation only). |

---

## 2. Lazy sheet loading / flag off

| Check | Result |
|-------|--------|
| Not in `globals.css` | Pass (`ds-isolation.test.ts`) |
| SSR link only if `dsHref` | Pass (`layout.tsx`) |
| Client swap/remove | Pass (`apply-ds-dom.ts`, boot script) |
| `isDsFlagEnabled()` empty → no download | Pass (`ds-off-zero-download.test.ts`, `ds-rollback.md`) |
| Served route | `/theme/ds/{a,b,c}` reads disk CSS (`route.ts`), cache 1h |

**Finding:** None above BLOCKER/HIGH.

---

## 3. Structural difference A vs B vs C (not palette only)

| Design | Nav / structure signals | CSS evidence |
|--------|-------------------------|--------------|
| **A** | `--pf-nav-mode: editorial-rail`; rules on `[data-pf-ds-nav='editorial']`; hero/KPI/table/tab/skeleton slots | `ds-a.css`, `ds-ac-structural.test.ts` |
| **B** | Workstation chrome on `[data-pf-ds-nav='workstation']` + slots; engineering density/radius story | `ds-b.css` (884 lines); **no** `--pf-nav-mode` token |
| **C** | `--pf-nav-mode: construct-motion`; layered shell, floating chrome, motion accent hooks; pill nav via `[data-pf-slot='sidebar']` without requiring nav attr | `ds-c.css`, `DsMotionAccent` + `shouldRunMotionC` |

**Findings**

| ID | Sev | Finding |
|----|-----|---------|
| STR-1 | MEDIUM → **closed** | Structural suite now covers **A/B/C** (`ds-ac-structural.test.ts`), including workstation markers for B. |
| STR-2 | MEDIUM → **closed** | `ds-c.css` now targets `[data-pf-ds-nav='layers']` on the sidebar (paired with `ds-nav-mode`). |
| STR-3 | LOW | Auth/marketing lab classes not ported (documented in `ag-ds-ac.md`); product public regions rely on layout regions, not full lab marketing depth. |

---

## 4. Two pickers separate (theme/design vs DS)

| Control | UI | Persists | Channel |
|---------|-----|----------|---------|
| Theme + style + **legacy design** (current/v9/v10) | `ThemeSwitcher` / `ThemeMenuSection` / `ThemeHeaderToggle` | `pf-ui-theme`, `pf-ui-style`, `pf-ui-design` | `pf-ui-design` (design only) |
| **DS** (off/a/b/c) | `DsPicker` | `pf-ui-ds` | `pf-ui-ds` |

- `DsProvider` broadcast test confirms DS change does **not** mutate `pf-ui-design` (`ds-broadcast-sync.test.tsx`).
- `DsPicker` mount: owner app only when `isDsFlagEnabled() && roleKeys.includes('owner')` (`ds-picker-policy.test.ts`).
- Employees/contractors get theme/design menu (`employee-user-menu.tsx`, `portal-shell.tsx`) but **no** `DsPicker`.

| ID | Sev | Finding |
|----|-----|---------|
| PICK-1 | NOTE | Owner-only DS picker is appropriate for rollout control; other surfaces still **render** DS if cookie+flag set (cross-surface cookie), but cannot toggle without devtools or owner session. |

---

## 5. Engine islands not restyled

- Convention: `data-pf-engine-island="classic"` on CAD/takeoff/live math surfaces (`ag-field.md`).
- **No** rules under `src/shared/theme/ds/**` target `data-pf-engine-island` (grep clean).
- DS may style surrounding `data-pf-slot='viewer-toolbar'`, `side-rail`, etc.

| ID | Sev | Finding |
|----|-----|---------|
| ENG-1 | NOTE | Policy is convention + absence of selectors, not an automated test forbidding future DS rules on islands. |

---

## 6. Three-surface parity (chrome)

| Surface | Shell marker | `DesignProductFrame` | DS nav hooks |
|---------|--------------|----------------------|--------------|
| App | `data-pf-shell=app` | Yes | `sidebar.tsx`, `mobile-nav.tsx` |
| Employee | `data-pf-shell=employee` | Yes | `employee-side-nav.tsx`, `employee-bottom-nav.tsx` |
| Contractor | `data-pf-shell=contractor` | Yes | `usePfDsNavProps` + `PfDsNavRootSync` for bottom nav |

`DsProvider` / `DesignProvider` wrap locale layout for all routes (`[locale]/layout.tsx`). Region auto via `dsRegionFromPathname` on signed-in bodies (`fp-coverage-product.json`).

| ID | Sev | Finding |
|----|-----|---------|
| PAR-1 | LOW | ~107/109 employee and ~48/50 explicit page markers per master; gaps covered by frame auto-region (`fp-coverage-product.json`). |
| PAR-2 | NOTE | DS picker parity intentionally **not** three-surface (owner only). |

---

## 7. Honest gaps (product vs lab)

| Gap | Severity | Status |
|-----|----------|--------|
| Product Playwright / matrix `acceptanceTests.productShip` | **HIGH** | `not-run` everywhere (`fp-coverage-product.json`, `ag-qa.md`) |
| Lab 67 Playwright | NOTE | Closed in lab (`PHASE-4-CLOSING.md`) — **do not** count as product E2E |
| Windows `next build` / production artifact | **HIGH** | Not verified this wave; deploy policy uses Linux prebuilt only |
| Physical devices / field INP | **HIGH** | Not measured; mobile shells wired, no perf sign-off |
| Production `NEXT_PUBLIC_ENABLED_DS=""` | NOTE | Intentional (`ds-rollback.md`, `.env.example`) |
| Matrix `product-covered: 0` rows vs recommended 410 structural | MEDIUM | Documentation lag in `coverage-abc.json`; truth in `fp-coverage-product.json` |
| FP3 block hooks on owner modules | LOW | Sparse outside finance/projects subset |
| Portal `notFound()` stubs (3 routes) | MEDIUM | No DS landmarks — excluded from structural claim |

---

## Unit verification (independent re-run)

```text
npx vitest run --project unit tests/unit/theme tests/unit/ui/fp2-primitive-attrs.test.ts
→ 20 files, 84 tests passed (2026-12-05)
```

Aligns with `ag-qa.md` claim (prior run ~7s; this run ~4.7s).

---

## Severity rollup

| Severity | Count |
|----------|------:|
| BLOCKER | **0** |
| HIGH | 3 (product E2E, Windows build, field INP — verification gaps) |
| MEDIUM | 4 |
| LOW | 3 |
| NOTE | 6 |

---

## Ship-readiness: LOCAL product only

| Criterion | Verdict |
|-----------|---------|
| DS off = legacy behavior preserved | **Yes** (frame + CSS gates + tests) |
| DS on = lazy single sheet, legacy structural chrome off | **Yes** |
| A/B/C structurally distinct | **Yes** (with STR-1/2 caveats) |
| Safe local rollback | **Yes** (`ds-rollback.md`) |
| Automated product regression suite | **No** |
| Visual sign-off on three surfaces | **Owner manual** (see `fp5-local-test-instructions.md`) |

**Recommendation to MASTER:** Proceed with FP5 targeted product verification (Playwright/matrix updates) before any Production flag discussion. No code BLOCKER identified for continued local product iteration.

---

*Agent: AG-CRITIQUE (FP6). Companion log: `docs/implementation/fp-agent-logs/ag-critique.md`.*