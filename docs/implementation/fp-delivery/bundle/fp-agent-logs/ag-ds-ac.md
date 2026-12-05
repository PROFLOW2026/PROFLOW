# AG-DS-A + AG-DS-C — product DS structural deepening

**Date:** 2025-12-05  
**Scope:** `src/shared/theme/ds/ds-a.css`, `src/shared/theme/ds/ds-c.css`, `tests/unit/theme/ds-ac-structural.test.ts`

## Design A (Premium Professional)

- Extended light/dark `--pf-*` reset: motion, density, control heights, status/danger aliases, mobile-app (`--pf-ma-*`) tokens, `--pf-nav-mode: editorial-rail`.
- Body typography: comfortable 1rem / 1.5, tabular nums (sans editorial — no mono rail).
- Editorial shell: sidebar item hover/padding, label-visible `.truncate`, brass rail `::before`, bottom-nav item rhythm, `[data-pf-slot='hero']` framed hero.
- Story hierarchy: KPI grid gap/padding, display metric sizing preserved; page header stack unchanged.
- Tables: `[data-pf-slot='table-shell']` border/shadow; `[data-pf-block='table']`; `[data-pf-primitive='table']` width; sticky header (md+); row select; `pf-ltr-island` / numeric alignment.
- Forms/dialogs: input/textarea/button sizes, dialog title padding, focus-visible rings, coarse pointer targets.
- Tabs: underline + brass inset active state on `[data-pf-slot='tab']`.
- Empty/loading: `[data-pf-primitive='empty']` icon cell; `[data-pf-primitive='skeleton']` muted pulse surface.
- Print/reduced-motion: unchanged gates; card hover elevation respects `prefers-reduced-motion`.

## Design C (Next Generation)

- Language tokens: `--pf-nav-mode: construct-motion`, `--pf-density: layered`, bottom-nav height.
- Layered canvas: body/main column gap; dark-mode radial glow on `body`.
- Detached chrome: sidebar group caps, pill active/hover nav; floating topbar/bottom-nav; bottom-nav-item pills.
- Page stack: hero layer with `[data-pf-ds-motion-accent]` blend (opacity only — no WebGL in CSS); page-header meta/description/actions.
- Cards/KPI: padded layers; kpi-grid gap; hover lift + shadow (disabled when `prefers-reduced-motion`; motion accent hidden in reduce).
- Tables: `[data-pf-block='table']` opaque shells; row hover/select; numeric/`pf-ltr-island` alignment.
- Forms/tabs/empty/skeleton: pill tab list; rounded inputs/buttons; dashed empty; skeleton blocks.
- Focus-visible + coarse pointer parity with A/B patterns.

## Tests

- `tests/unit/theme/ds-ac-structural.test.ts` — gating smoke + marker presence for both sheets.

## Size (post-change)

| File | Lines | Bytes (~gzip raw) |
|------|------:|------------------:|
| `ds-a.css` | 809 | ~24,800 |
| `ds-c.css` | 866 | ~26,700 |

Both well under the ~80KB per-file budget.

## Gaps (intentional / blocked)

- **Auth/marketing regions:** no `data-pf-auth*` / `data-pf-marketing*` hooks in product TSX yet — lab `.a-mkt-*` / `.c-marketing-*` classes not ported (would need markup selectors).
- **Lab-only surfaces:** charts (`.a-chart`, `.c-chart-svg`), takeoff viewport chrome, infra compare panes — remain lab-scoped; product routes use engine components without matching `data-pf-*` shells.
- **Design A dark token breadth:** A keeps a tighter token set than C/B for status neutrals; expand only if components reference missing `--pf-status-*` at runtime.
- **Motion accent:** CSS hooks only; WebGL mount remains `DsMotionAccent` + `shouldRunMotionC` — no CSS animation loops.