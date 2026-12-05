# AG-DS-DEPTH — marketing, charts, field/infra chrome (product selectors)

**Date:** 2025-12-05  
**Scope:** `src/shared/theme/ds/ds-{a,b,c}.css`, minimal `data-pf-*` hooks in marketing / charts / field / auth / infra overlay shells.

## Landed

### Design system CSS (all gated `html[data-pf-ds='a'|'b'|'c']`)

| Surface | Selectors | A | B | C |
|--------|-----------|---|---|---|
| Marketing | `[data-pf-region='marketing']` + `marketing-header`, `hero`, `title`, `cta-row`, `marketing-stage`, `cta` | Editorial hero + brass header rule, framed screenshots | Compact type + tight CTAs | Layered hero, pill CTAs, stage shadow (motion accent unchanged — `DsMotionAccent`) |
| Charts | `[data-pf-block='chart']` → `svg` text/lines/paths (no demo data) | Framed editorial shell | Dense engineering frame | Layered card + soft grid strokes |
| Field | `[data-pf-region='field']` → `actions`, `viewer-toolbar`, `side-rail`, `viewport-chrome`, `compare` | Brass inset action bar, rail borders | Workstation-dense toolbars | Floating blur chrome, rounded viewport |
| Auth | `[data-pf-region='auth']` → `auth-card`, `title`, form `submit` buttons | Page gradient + brass card rim, editorial title, elevated CTA | Flat engineering card, compact fields/submit | Radial page glow, layered card, pill submit |
| Infra overlay | `[data-pf-slot='overlay-actions']` + `overlay-bar-shell`; `[data-pf-slot='viewport-chrome'][data-pf-overlay='infra']` (+ `compare` on 2-photo step) | Accent pin bar + inset compare ring | Dense bar radius + outline compare frame | Blur bar border + soft inset compare glow |
| Engine | — | **No** rules target `[data-pf-engine-island]` (grep clean on `src/shared/theme/ds/**`) |

### Product markup (hooks only)

- **Marketing:** `data-pf-slot="marketing-header"` (header), `cta-row` (hero / financial / final CTAs), `data-pf-block="cta"` + `title` (final CTA), `data-pf-slot="marketing-stage"` (screenshot frames). Existing `data-pf-block="hero"` / `title` on hero retained.
- **Charts:** `data-pf-block="chart"` on `pressure-history-chart`, `gantt-chart` desktop timeline.
- **Takeoff:** `data-pf-slot="viewport-chrome"` on plan pane section (engine stays inside `data-pf-engine-island`).
- **Infra:** `data-pf-block="compare"` on saved-comparisons list in locate panel; overlay trial **live/compare** viewports use `viewport-chrome` + `data-pf-overlay="infra"` (engine island only on viewport); `OverlayBar` / pin toolbars use `data-pf-block="actions"` + `overlay-actions`.
- **Auth:** `data-pf-slot="auth-card"` on owner/contractor/employee/onboarding cards (region already on layouts/pages).

### Tests

- Extended `tests/unit/theme/ds-ac-structural.test.ts` needles for depth section banner + region/block markers.

### Size (post-change)

| File | Bytes (approx.) | Budget |
|------|----------------:|--------|
| `ds-a.css` | ~30 KB | &lt; 80 KB |
| `ds-b.css` | ~31 KB | &lt; 80 KB |
| `ds-c.css` | ~33 KB | &lt; 80 KB |

## Remaining gaps

- **Finance bar charts:** Product financials routes use KPI grids/tables, not lab-style bar figures; no `data-pf-block="chart"` on finance overview yet. When a shared finance chart primitive ships, wrap with `chart` + reuse existing CSS.
- **Auth without auth-card:** `setup`, supplier RFQ public pages use `data-pf-region="auth"` but no shared card shell yet — depth applies only where `auth-card` exists.
- **Marketing sections:** Mid-page section titles (capabilities, FAQ, etc.) rely on utility classes only; optional `data-pf-block="title"` pass if editorial hierarchy needs more DS differentiation.
- **Design B field `tabs-list`:** Shared `TabsList` already exposes `data-pf-slot="tabs-list"`; B-specific field tab chrome is inherited from global B tab rules, not field-scoped extras.

## Files changed

- `src/shared/theme/ds/ds-a.css`
- `src/shared/theme/ds/ds-b.css`
- `src/shared/theme/ds/ds-c.css`
- `src/modules/marketing/ui/landing-header.tsx`
- `src/modules/marketing/ui/public-homepage.tsx`
- `src/modules/marketing/ui/screenshot-frame.tsx`
- `src/modules/electrical-takeoff/ui/takeoff-workspace.tsx`
- `src/modules/infra-mapping/ui/infra-locate-panel.tsx`
- `src/modules/planning/ui/gantt-chart.tsx`
- `src/modules/material-market/ui/pressure-history-chart.tsx`
- `src/app/[locale]/(auth)/layout.tsx`
- `src/app/[locale]/contractor/(auth)/layout.tsx`
- `src/app/[locale]/employee/(public)/login/page.tsx`
- `src/app/[locale]/onboarding/page.tsx`
- `src/modules/project-workspace/ui/infra-overlay-trial.tsx`
- `src/modules/project-workspace/ui/infra-overlay-controls.tsx`
- `tests/unit/theme/ds-ac-structural.test.ts`
- `docs/implementation/fp-agent-logs/ag-ds-depth.md` (this file)