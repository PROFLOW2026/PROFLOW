---
name: Phase 4 Design Systems
overview: "Phase 4 מאושר לביצוע (W0–W6): אפיון, מעבדה 4174, 60+ מסכים, 23 תוצרים. baseline מיפוי: d18c3c4b98272133a8c1458b45ae0baa2366691b. אין בנייה ב-src עד אישור נפרד."
todos:
  - id: w0-map
    content: "W0 מיפוי מלא מהקוד: page/layout/רכיבים/חלונות/נייד/דגלים/הרשאות/משטחים ציבוריים; פער 445/449; גלאי דריפט; לא explicit exclusion כעקיפה"
    status: completed
  - id: w0-baseline
    content: "Baseline הגנות מקוד/בדיקות/תיעוד: Current/V9/V10, כספים, FAB, הרשאות, CAD/XREF/Takeoff, שלושה משטחים"
    status: completed
  - id: w1-arch
    content: סגירת קדימות 4 צירים, בידוד מעבר ל-:not, פורטלים, Theme ב-A/B/C, restore ל-off, בלי metadata בלי אישור
    status: completed
  - id: w1-picker
    content: מפרט בורר חדש Off/A/B/C נפרד, מיקום desktop/mobile, מדיניות גישה; עובד/קבלן מכוסים בעיצוב גם אם הבורר מוגבל
    status: completed
  - id: w2-lab
    content: "מעבדת React 4174: טוקנים A/B/C, ספריית רכיבים, בורר מעבדה עם restore"
    status: completed
  - id: w2-feasibility
    content: "היתכנות על העתקי תצוגה מהמוצר (לא src, לא עסקי): shell/nav/MoneyText/טבלה/טופס/dialog/drawer/select/date/menu/chart/upload/CAD chrome/takeoff review"
    status: completed
  - id: w3-screens
    content: 20×3 ליבה זהה + חבילת משטחים ציבוריים; UX שונה מהותית לא שלוש פלטות
    status: completed
  - id: w3-locales
    content: he-IL + ar RTL; en + ru LTR; טקסט ארוך, מספרים, מטבע, תאריכים, שדות מעורבים
    status: completed
  - id: w4-gallery-perf
    content: גלריה 4174, יעדי ביצועים מספריים מול Current, DS=off ללא מנועי A/B/C, Lighthouse בתיקיית
    status: completed
  - id: w5-dossier
    content: 23 תוצרים + תוכנית סוכנים מלאה + מקביליות + בדיקות קבלה + rollback; אין החלטות ארכיטקטורה פתוחות
    status: completed
  - id: w6-critique-stop
    content: ביקורת עצמאית, תיקון כל הממצאים במעבדה, בדיקות חוזרות; עצירה רק לפני FP0 ב-src
    status: completed
  - id: dq-gate-36
    content: "שער איכות: 12 מסכים × A/B/C לעומק (שיווק, היום, כספים, פרויקטים, סקירה, כתב כמויות, חשבון חלקי, כימות, תשתיות, עובד, קבלן, טופס/חלון) לפני הרחבה ל-90"
    status: completed
  - id: dq-expand-90
    content: 90 דוגמאות במעבדה (30×3) וצילומי המטריצה. שער האיכות שנבדק מחדש הוא 39 המסכים, 13/13/13 אחרי התיקון
    status: completed
  - id: dq-perf-abc
    content: "נמדד 2026-12-04T20:36:53Z. חמש דגימות. תקציב 3914ms. Off/A/B/C עוברים. WebGL כבוי 4694, דלוק 4849. הסף לא הוזז."
    status: completed
  - id: dq-fp-plan
    content: תוכנית MASTER סופית + החלטת בורר מוצעת (בעלים בלבד מאחורי Feature Flag); בלי שינוי הרשאות
    status: completed
  - id: axes-combine
    content: "ארבעת הצירים פעילים יחד: מבנה Current/V9/V10, גימור Classic/Modern/Premium, צבע A/B/C, תאורה. בלי 72 עיצובים נפרדים."
    status: completed
  - id: dq-delivery
    content: "מסירת phase4-systems-lab.zip אחרי שער 39/39, צילומים 90+234, סרטונים, ומדידת 20:36:53Z"
    status: completed
isProject: true
---

# Phase 4 — Three Complete Design Systems (corrected)

Canonical project plan. Stored only under this repo `.cursor/plans/`. Do not overwrite [`.cursor/plans/exlfy_three_design_systems.plan.md`](.cursor/plans/exlfy_three_design_systems.plan.md).

**Product `src/` is still gated.** No edits to live product `src/`, existing picker/Current/V9/V10, SQL, push, deploy, CAD/Takeoff engines, service restarts, or Advanced Lab overwrites.

**Phase 4 lab execution (W0–W6) is Owner-approved.** Complete characterization inside `docs/design/systems-lab/` only. Stop before any full product build in `src/` until **separate** Owner approval for FP0+.

Previous Phase 4 scope is **kept and expanded**. Nothing below shrinks the 20×3 lab, the 23-item dossier, isolation, or the future 100% product coverage goal.

---

## Status of this document

- Direction from the previous plan: still valid.
- **Lab waves W0–W6:** **approved — execute to completion** (gallery, dossier, tests, measurements).
- **Product implementation (FP0+ in `src/`):** **not approved** until dossier sign-off and explicit FP kickoff.
- This revision closes the 13 Owner corrections and the original 19-section brief.

---

## What this phase is

Characterization + isolated proof + one canonical future-execution dossier for **three complete design systems (A / B / C)** covering **all in-scope EXLFY user UI**.

It does **not** implement A/B/C in the live product. A later Owner-approved product wave would add a **fourth visual axis** without mutating Current / V9 / V10.

Preserve: Current, V9, V10, `pf-ui-design` / `data-pf-design`, design-lab V4–V10, Advanced Lab ADV-01–18 on port **4173**, all shipped product behavior listed in Baseline.

Lab only: `docs/design/systems-lab/` on port **4174**. Own lab `package.json`. Do not touch product [`package.json`](package.json).

---

## Facts from current code (do not invent)

- Three shipped axes: Theme `pf-ui-theme` (`light|dark|system`), Style `pf-ui-style` (`classic|modern|premium`), Design `pf-ui-design` (`current|v9|v10`). Config: [`src/shared/theme/design/config.ts`](src/shared/theme/design/config.ts), [`src/shared/theme/theme-boot-script.tsx`](src/shared/theme/theme-boot-script.tsx).
- Existing switcher (unchanged): [`src/components/shell/theme-switcher.tsx`](src/components/shell/theme-switcher.tsx) — header `lg+`, user menu below `lg`; mounted on owner / employee / contractor; **not** on `(auth)`.
- Signed-in bootstrap prefers **auth metadata then cookie** for theme/style/design ([`src/shared/theme/get-theme-bootstrap.ts`](src/shared/theme/get-theme-bootstrap.ts)). Design writes `user_metadata.ui_design_preference` via `POST /api/preferences/ui-design`.
- V9/V10 CSS is **always imported** in `globals.css`, scoped by `[data-pf-design='v9'|'v10']`.
- Radix Dialog/Sheet/Select/Dropdown/Popover/Tooltip portal to **`document.body`** (no custom container). No CSS-in-JS in `src`.
- Engine islands already force `data-pf-style='classic'` on CAD/PDF/video subtrees.
- Locales in [`src/shared/i18n/config.ts`](src/shared/i18n/config.ts): `he-IL` RTL, `en` LTR, `ar` RTL, `ru` LTR.
- **445 vs 449:** `EXPECTED_DESIGN_PAGE_COUNT = 445` = git-tracked `src/app/**/page.tsx` in the coverage test. Disk glob = **449** because **4 untracked `/dev/` pages** exist. Two additional tracked files are not routes (`_project-tasks-page.tsx`, `settings-hub-page.tsx`). Mapping uses disk + git + non-page UI. Do not treat 449 as “missing V9 coverage”.
- Today V9/V10 **exclude** families `dev-harness`, `public-auth`, `public-live` in [`src/shared/theme/design/route-family.ts`](src/shared/theme/design/route-family.ts). **That blanket exclusion is rejected for A/B/C.**

---

## Correction 1 — Full coverage; engine vs chrome

A/B/C must cover **all user-facing UI**. Blanket exclusion of public-auth and live camera is **removed** for the new axis.

**Engine vs chrome (closed):**

- **Frozen engines** (no visual rewrite of internals): `CadWebGlRenderer`, takeoff detection/XREF/library workers, infra live player internals, map/canvas math, plan renderer internals.
- **In-scope chrome:** shells, buttons, menus, dialogs, drawers, toolbars, side panels, overlays, empty/loading/error, print frames, file-viewer chrome, camera **layout and controls** around the frozen player.

**In the mapping (mandatory rows, not optional):**

- Marketing homepage (`[locale]/page.tsx` + [`src/modules/marketing/ui`](src/modules/marketing/ui))
- Sign-in / sign-up (org, employee login, contractor auth)
- Forgot / reset password
- Invitations (`accept-invite`, contractor `activate`)
- Onboarding / setup
- Demo
- Permission / not-allowed / `error.tsx` / `not-found.tsx`
- Upload / download / file viewers (`documents`, `tools/view`, plans, company-files)
- Camera chrome (infra recorder/host + public live chrome)
- Print (`billing-plan/.../print` and other print payloads)
- All three user surfaces: `(app)`, `employee/(shell)`, `contractor/(portal)`
- Legal, supplier-rfq, portal/customer/vendor

**Dev-only (`/dev/*`):** classify as `dev-harness`. Not in the 100% **user-facing** coverage target. **Never** mark them as full A/B/C coverage.

**Future exclusion rule:** a screen may be omitted from A/B/C only with a **per-item written reason** and **explicit Owner approval**. `explicit exclusion` is not a coverage shortcut. An excluded row stays `not-covered`.

**Lab vs product:** lab proves languages on representative screens. Future product build target = **100% of in-scope user UI × A/B/C**.

---

## Correction 2 — Four axes combine (Owner revision 2026-12-05)

The earlier "style inert / design stored but not visual" rule is **superseded**.
All four pickers stay stored and stay visible together. There are 36 pairings of
Current/V9/V10 × Classic/Modern/Premium × Off/A/B/C, and 72 with light/dark.
They are layers, not 72 separate designs.

```mermaid
flowchart TD
  boot[Boot_cookies_and_flag]
  ds{data-pf-ds}
  offPath[Theme_Style_Design_as_before]
  onPath[All_four_axes_visible]
  boot --> ds
  ds -->|"absent_off_invalid_flagOff"| offPath
  ds -->|a_or_b_or_c| onPath
  onPath --> color[DS_colors_backgrounds_accents]
  onPath --> finish[Style_radius_density_finish]
  onPath --> structure[Design_layout_landmarks_charts]
  onPath --> light[Theme_light_or_dark]
```

**Axes (independent storage, unchanged cookies):**

- Theme: `pf-ui-theme` — light / dark / system
- Style: `pf-ui-style` — classic / modern / premium. Owns radius, density, finish, and component metrics.
- Design: `pf-ui-design` — current / v9 / v10. Owns layout, landmarks, charts, and information order. Never rewritten by the A/B/C picker.
- DS: `pf-ui-ds` — off / a / b / c. Owns colors, backgrounds, accents, and identity that does not replace the other axes.

**When DS=off:** the product looks and behaves as before this revision. No compose override, no A/B/C sheet.

**When DS=A/B/C:**

- Theme still applies. Each language keeps its light and dark color tokens.
- Style still applies inside the product and on body portals. `axis-compose.css` reasserts that style's radius, density, type scale, and shadow on `html…:root`, at higher specificity than the A/B/C token block.
- Design still applies. V9/V10 landmarks and finance chrome mount. Their layout CSS is not disabled. Their palette and zero-radius blocks stay gated so they do not replace A/B/C colors or the style radius.
- A/B/C does not mount a second finance chart. V9/V10 charts keep their structure and take A/B/C bar colors.
- Auth and marketing regions keep the A/B/C metrics they already shipped with. The compose file restores those metrics only inside `[data-pf-region='auth']` and `[data-pf-region='marketing']`.

**Cascade:**

1. A/B/C sheets still load last and still own color tokens.
2. Style and design color blocks stay gated, so they do not repaint A/B/C.
3. Design layout rules and style component hooks are not gated.
4. Structural tokens inside the product come from the active style, not from the A/B/C reset.

4. Structural tokens on `html` come from the active style while A/B/C is on. Auth and marketing regions keep the shipped A/B/C metrics.

**Still in force:**

- A/B/C CSS and C motion load only when `ds` is a/b/c. Off does not download them.
- Portals on `document.body` inherit the html tokens, so style metrics and A/B/C colors reach dialogs.
- Components consume `var(--pf-*)`.
- Engine canvases stay frozen. Chrome around them uses the active axes.
- Login still resolves theme, style, and design from metadata then cookie. A/B/C stays cookie-only. After login every stored axis applies.
- Logout still resets theme, style, and design. The A/B/C cookie remains a browser overlay.
- Changing Current/V9/V10 or Classic/Modern/Premium writes the same cookies as before and now changes the visible product immediately.
- Invalid or flag-off A/B/C is off. Rollback is `pf-ui-ds=off`.

Rejected: stuffing A/B/C into `DESIGN_PREFERENCES`; three module copies; Shadow DOM; extra Next apps; 72 separate designs.

---

## Correction 3 — New picker (closed)

- Existing picker **unchanged** (same component, same copy, same persistence).
- New picker is a **separate control**: Off, Design A, Design B, Design C.
- **Lab:** the new picker is part of every lab example, including **restore to previous** (off → stored Current/V9/V10 stills / lab mock of off). Placement: lab chrome desktop; compact control on mobile; not covering FAB or primary actions.
- **Future product placement (locked):** sibling of existing switcher — `ThemeHeaderToggle` area on `lg+`, user-menu section below `lg`. **Not merged into** [`theme-switcher.tsx`](src/components/shell/theme-switcher.tsx) in a way that changes current items. New files under future `src/shared/theme/ds/` + a small mount in the three shells.
- **Access policy (locked):**
  - Lab: visible to lab users.
  - Future product: visibility **may** be limited (feature flag + org owner / operators). Restricting who can **switch** does **not** reduce A/B/C coverage of employee or contractor UI. Same permission → same capability on all surfaces ([three-surface parity](docs/product/infra-three-surface-parity-matrix.md)).
- **Auth metadata `ui_ds_preference`:** **not implemented** in Phase 4 and **not in the future product file list** unless the Owner later approves a written justification. Reason: DS is an overlay flag, not a cross-device identity preference yet; writing it would mutate user records; cookie + BroadcastChannel are enough to prove restore. Existing `ui_theme_preference` / `ui_style_preference` / `ui_design_preference` stay untouched.

---

## Correction 4 — Three real systems, not palettes (closed)

Same **capabilities, actions, and demo records**. **Not** the same visual layout. “Identical information architecture” means the user can complete the same jobs, not that cards sit in the same grid.

Each of A/B/C must specify and prove:

- App shell and navigation structure
- Toolbars / rails
- Information hierarchy
- Dashboard composition
- Screen composition
- Card structure
- Table presentation
- Mobile views
- Edit workflows
- Motion language
- Unique components
- Full graphic language (type, density, radius, focus, 44px targets, reduced-motion, no horizontal scroll)

**Languages (starting point, refined after critique; not copies of lab variants):**

- **A Premium Professional** — editorial business UI; finance-first hierarchy; Hebrew type. Inspired by V1 / ADV-10 / ADV-13. Subtle motion. No 3D.
- **B Engineering Pro** — workstation information design; dense engineering modules; readable CRM/quotes. Inspired by ADV-14 / ADV-08. **Not** a full-app CAD/hacker-dark skin.
- **C Next Generation** — layered composition and module storytelling; SVG/CSS motion first; WebGL **only** with a real EXLFY purpose, never on the CAD canvas, onDemand, disposed offscreen. Inspired by ADV-09 / 16 / 17 and selected ADV-18.

---

## Correction 5 — Real product display components (closed)

Lab primitives that **reimplement APIs** of [`src/components/ui`](src/components/ui) (~41 files) are required but **not sufficient**.

Add an isolated **feasibility harness** that copies/adapts **display** layers only (props/layout/slots). **Forbidden:** importing `src/modules/*/application`, server actions, Supabase, RLS, workers, Production services. **Forbidden:** editing `src`.

Minimum feasibility set (copy display contracts):

- Shell + navigation — [`app-shell.tsx`](src/components/shell/app-shell.tsx), employee/contractor shells
- [`MoneyText`](src/components/patterns/money-text.tsx) + [`formatMoneyString`](src/shared/money/format.ts)
- Complex table — [`ResponsiveTable`](src/components/patterns/responsive-table.tsx) + main-app list kit
- Complex form — main-app form grid + a dense domain form layout (BOQ or expense **layout only**)
- Dialog, Sheet/Drawer, Select, DateRangeSelector, Dropdown action menu
- Chart stand-in from product patterns (no recharts in `src`; use existing SVG/lab charts)
- File upload chrome (`EvidenceUploader` layout)
- Loading / error / empty / `SubmitButton` `aria-busy`
- Mobile employee + contractor frames
- CAD **chrome** — [`cad-preview-chrome.tsx`](src/modules/external-storage/ui/cad/cad-preview-chrome.tsx) (not `CadWebGlRenderer`)
- Takeoff **review chrome** vs contractual BOQ chrome — [`takeoff-boq-panel.tsx`](src/modules/electrical-takeoff/ui/takeoff-boq-panel.tsx) vs [`boq-panel-client.tsx`](src/modules/boq/ui/boq-panel-client.tsx)

Document in `docs/design/systems-lab/mapping/component-origin.json`: `product-copy` vs `lab-reconstructed` vs `frozen-engine`.

Money display in the lab copies **formatted strings** from fixtures that match product two-decimal rules. Do not reimplement [`profit.ts`](src/modules/financials/domain/profit.ts).

---

## Correction 6 — Mapping W0 from current disk

Script: `docs/design/systems-lab/scripts/map-product.mjs` (read-only walk of `src/app`, `src/modules`, `src/components`).

Map more than `page.tsx`:

- Shared components and their instances
- Dynamic segments / permission-gated variants
- Feature flags and in-code kill switches (`ENABLED_DESIGNS`, `ENABLED_STYLES`, future `ENABLED_DS`)
- Dialog/sheet-only UI
- Mobile-only chrome (bottom nav, FAB, employee/contractor menus)
- Multi-step flows (onboarding, import wizard, takeoff upload)
- New modules not in stale 445 commentary (RFI, defects, safety, billing-plan, OCR, banking, goals, …)
- Public surfaces listed in Correction 1
- Professional surfaces (CAD chrome, takeoff, infra, plans)
- Third-party wrappers

**Per row:** source, path, components, dependencies, users, permissions, A/B/C adaptation (chrome vs engine), tests, owning agent, status. Status `covered` is allowed only for in-scope UI actually designed. Excluded-without-Owner-approval is invalid.

**Drift detector:** mapping hash vs glob of `page.tsx` + `layout.tsx` + named overlay components. Future product coverage test fails on unmapped new UI. Do **not** add an `explicit exclusion` escape hatch to that test.

Outputs: `mapping/screens.json`, `mapping/components.json`, `STATE-OF-PRODUCT.md`, `coverage-abc.json`.

---

## Correction 7 — Four locales (closed)

Plan and lab proof for **all four**: `he-IL`, `en`, `ar`, `ru`.

- RTL: Hebrew **and** Arabic (mirroring, start/end, FAB physical sides already `left-4` in RTL).
- LTR: English **and** Russian.
- Long strings, number/currency/date formatting, mixed-language fields (Hebrew labels + Latin SKUs, Arabic + digits).
- Hebrew-only RTL is **not** sufficient.

---

## Correction 8 — Baseline of shipped protections

Build `docs/design/systems-lab/dossier/BASELINE.md` from **tests/docs/code**, not memory. Do not regress:

- Current/V9/V10: [`tests/unit/theme/design-preference.test.ts`](tests/unit/theme/design-preference.test.ts), `design-surfaces.test.ts`, `design-engine-boundary.test.ts`, `design-state-preservation.test.tsx`, [`tests/e2e/design/design-switch.spec.ts`](tests/e2e/design/design-switch.spec.ts)
- Money two decimals: [`tests/unit/shared/money.test.ts`](tests/unit/shared/money.test.ts); VAT out of profit; commitment ≠ expense; pending changes not in contract
- No horizontal scroll: [`tests/e2e/fixtures/layout.ts`](tests/e2e/fixtures/layout.ts) `assertNoPageHorizontalOverflow` (must not fake via `overflow: hidden` on html/body)
- Button loading: `aria-busy` / `data-loading` — [`tests/ui/button-interaction.test.tsx`](tests/ui/button-interaction.test.tsx)
- FAB: hide on `/new` `/edit`; RTL side; clearance above bottom nav — [`tests/unit/shell/quick-create-fab.test.ts`](tests/unit/shell/quick-create-fab.test.ts). Geometry vs in-page Save is **documented unverified** (`bug-05/SCREENS_AT_RISK.md`) — keep as known gap, do not mark PASS
- Permissions + three-surface parity (infra, takeoff, goals)
- Presence (clock / takeoff attr / field DG) — disambiguate in baseline
- Storage uploads / isolation
- CAD, XREF, takeoff zoom/focus/fixture marks, classification libraries, PDF/Excel export tests
- Personas skill: Hebrew-first, print preview-only / no PDF download (**doc-only** for quote PDF — record as untested)

---

## Lab screens (kept 20×3, plus public/special pack)

**Core 20 × A/B/C (60)** — same jobs and demo records, **different visual structure**:

1. Full marketing page
2. Sign-in
3. Today
4. Financials
5. Project list
6. Project review
7. Contractual BOQ (not electrical)
8. Progress invoice
9. Expenses / procurement
10. Tasks
11. Infra (locations, photo compare — real infra semantics)
12. Plan viewer **chrome** (static stand-in; not CadWebGlRenderer)
13. Electrical takeoff review chrome (distinct from contractual BOQ)
14. Documents
15. Employees
16. Employee mobile
17. Contractor mobile
18. Settings
19. Complex form
20. Complex edit dialog

**Surface pack × A/B/C (additional, not a substitute):** forgot/reset; accept-invite; onboarding; demo; error/not-allowed/404; upload+file viewer chrome; live/camera chrome; print; employee login/pin; contractor sign-in/activate.

Plus component library (all primitives, all states, A/B/C) and the feasibility harness.

Gallery on **4174**: screen × A/B/C; desktop/tablet/mobile; motion on/off; WebGL on/off (C only); compare Current/V9/V10 stills; perf HUD; **new picker with restore**. Advanced Lab stays on **4173**.

---

## Correction 9 — MASTER and real agent roster

Not “eight generic waves”. Agents are sized to the work. Shared files have **one owner**. Screen agents consume frozen primitives; they do not edit `lab/ui` or architecture.

**Characterization agents (this phase, no `src/`):**

- MASTER — schema, token contract, money copy rules, file ownership, integration, stop-gate
- Architecture / isolation — `docs/design/systems-lab/architecture/`
- Mapper / drift — mapping scripts (read-only `src`)
- Baseline — BASELINE.md from tests/docs
- Design A / B / C token+shell authors — separate CSS files
- Shared lab primitives — `lab/ui/`
- Feasibility copies — `lab/feasibility/`
- Marketing / Auth-public / Finance / Projects-BOQ / Field-infra / People
- Employee surface / Contractor surface
- Professional chrome (CAD chrome, takeoff review)
- Mobile
- Motion/WebGL (C only)
- Performance
- A11y + four locales
- Tests
- Independent critique
- Final integrator / dossier

Each agent packet: scope, allowed files, forbidden files, tasks, dependencies, deliverables, tests, Definition of Done, MASTER handoff.

Coverage matrix column `ownerAgent` is mandatory.

**Future product agents (documented in dossier item 11–14, not started):** same split plus a single owner for `src/shared/theme/ds/**`, a single owner for V9/V10/style **gates**, per-module chrome adapters. No two agents edit `globals.css`, `theme-boot-script.tsx`, or `route-family.ts` without MASTER serialization.

Forbidden to all characterization agents: `src/**`, product `package.json`, CAD/takeoff engines, SQL, Advanced Lab overwrites, restarting 4173 or workers.

---

## Correction 10 — Numeric performance (closed starting contract)

Measure Current (and V9/V10) and lab A/B/C under **identical** Playwright/Lighthouse conditions. `LH_TMPDIR` + output **inside the repo**. If Lighthouse EPERM remains, record **failed** — Playwright vitals are not Lighthouse.

**DS=off / Current+V9+V10 must not load** ds CSS, ds JS, animation engines, Three.js, or C WebGL. Assert no extra RAF besides CAD. Adding A/B/C must not regress Current/V9/V10 when off.

Starting thresholds (calibrate numerically in W4 against the measured Current baseline; do not invent a fake LCP today):

- LCP: ≤ max(Current, 2500ms) + 150ms on the same lab/product screen
- CLS: ≤ 0.1 and ≤ Current + 0.02
- INP: ≤ 200ms
- Route transition: ≤ Current + 50ms
- Decorative FPS: ≥ 50 when motion on; **0 FPS / no RAF** when still or onDemand (valid)
- CAD/engine FPS and CPU/GPU: **no regression** vs Current (chrome-only; no decorative WebGL beside `CadWebGlRenderer`)
- Heap: 10× A↔B↔C toggle, after GC ≤ baseline + 20MB; dispose GL contexts
- Dual render loops: forbidden except the CAD renderer
- Transfer: ds CSS ≤ 80KB gzip per language; C WebGL chunk **not** requested on off/A/B

Exceptions need a written justification in the perf report (e.g. C marketing WebGL onDemand).

---

## Correction 11 — Acceptance tests

No PASS from “page loaded”.

Layers (separate columns):

- Static coverage (mapping row exists × A/B/C)
- Automated unit/UI (tokens, leak, money, landmarks, picker restore, locale dir)
- Interaction (forms, dialogs, nav, permissions **mocked** in lab)
- Manual (gallery review)
- Physical device: **Owner acceptance only** — never PASS from 390 CSS emulation

Per screen × A/B/C: display, actions, data, permissions, forms, nav, windows, error, loading, mobile, a11y, locales, design isolation.

If an environment cannot run a check: status `not-run` + future acceptance condition. Do not relabel Playwright as Lighthouse.

Close Phase 1–3 lab gaps in the lab: Lighthouse temp dir, opaque-background contrast walk, memory `precise-memory-info` or n/a, isolation toggle A→B→C→A with no leftover classes.

---

## Correction 12 — Canonical dossier at end of Phase 4 (23 items kept)

Index: `docs/design/systems-lab/dossier/README.md`

1. STATE-OF-PRODUCT
2. Full screen/component mapping
3. Coverage matrix A/B/C (100% in-scope user UI as **build** target; lab = representative + surface pack)
4. Three language specs
5. Three component libraries
6. Working representative screens
7. Comparison gallery
8. Final isolation architecture (this document’s axis rules)
9. New picker spec
10. Preservation plan for Current/V9/V10
11. MASTER agent plan
12. Agent roster
13. Parallelism / file-ownership plan
14. Full wave plan (characterization **and** future product)
15. Test plan
16. Numeric performance plan
17. A11y + mobile + four locales
18. Expected future `src` file list
19. Risks / remaining blockers
20. Rollback
21. Acceptance criteria
22. Independent critique
23. **One unified execution plan** with **no open architectural decisions**

Closed decisions are listed in this plan (axes, picker, metadata, coverage, engines vs chrome, locales, perf method, agent file ownership). Remaining blockers may only be **measurement results** (Lighthouse EPERM, physical device), not architecture.

Future product file list (when later approved, still no SQL/push/deploy unless separately granted): `src/shared/theme/ds/**`, boot fragment, second switcher mounts, `ds-a|b|c.css`, lazy import from layout, gates on existing style/V9/V10 sheets, DS shells on three surfaces **and** public/auth/live/print chrome. Frozen: `lit.css` content, classic/modern/premium **behavior for DS=off**, `design-v9.css` / `design-v10.css` **content except gates**, `src/modules/design-lab`, CAD/takeoff engines.

---

## Waves (characterization only)

- **W0** Mapping + Baseline + drift detector
- **W1** Architecture + picker spec (docs only)
- **W2** Lab bootstrap + primitives + feasibility copies
- **W3** Core 20×3 + surface pack + four locales
- **W4** Gallery + numeric perf + Lighthouse-safe temp
- **W5** 23-item dossier + full agent/execution plan
- **W6** Independent critique; fix characterization gaps

**Stop.** No product `src` until explicit Owner approval of the dossier.

---

## Correction 13 — Current-phase constraints (unchanged)

No live product change; no `src`; no existing designs; no existing picker; no user data/permissions; no business logic; no SQL; no push; no deploy; no CAD/Takeoff engines; no restart of live services; no overwrite of existing labs; no full execution start.

This revision is **plan-only**.

---

## Independent critique of this corrected plan (done before delivery)

| Owner requirement | Previous gap | Now |
|---|---|---|
| Full coverage | public-auth + live excluded like V9 | Removed for A/B/C; engine vs chrome; dev classified; no fake coverage |
| Four axes | `:not` on V9/V10 only | Token reset + gates + structural + portals + lazy load + event table |
| New picker | implied in same menu; metadata assumed | Separate control; access ≠ coverage; **no** `ui_ds_preference` without Owner |
| Real systems | risk of palettes / identical layout | Distinct UX required; IA = capabilities not pixels |
| Real components | lab reconstructions only | Feasibility copies of named product display components |
| Mapping | page.tsx + stale 445 | 445 vs 449 explained; overlays/flags/mobile/public; drift detector |
| Locales | Hebrew RTL emphasized | he/ar RTL + en/ru LTR |
| Baseline | not a W0 artifact | Tests/docs/code inventory |
| Agents | eight waves | Roster + file ownership + matrix owners |
| Perf numbers | qualitative | Thresholds + DS=off zero-cost + CAD isolation |
| Acceptance | load as pass risk | Layered statuses; `not-run` allowed |
| Completeness | architecture left to build | Decisions closed here |
| Isolation constraints | already present | Restated; execution still gated |

Remaining honest limits (not architecture holes): physical-device PASS is Owner-only; Lighthouse may still EPERM on this Windows path; FAB vs in-page Save geometry is already unverified in product docs; quote “preview-only / no PDF download” is skill-level, not a dedicated test.
