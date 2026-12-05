# FP0 baseline — product design systems

Recorded before the first product design-system edit, then updated with what that edit contains.

- Git HEAD: `d18c3c4b`
- `src/app/**/page.tsx`: 449
- Tracked `src` was clean. Untracked local work left untouched: `src/app/[locale]/dev/design-lab`, electrical takeoff dev pages and APIs, and `src/modules/design-lab`.

## What landed

A fourth axis, separate from theme, style, and Current/V9/V10:

- Cookie `pf-ui-ds` = `off|a|b|c`. Default and invalid values resolve to `off`.
- `NEXT_PUBLIC_ENABLED_DS` empty forces `off` and no design stylesheet.
- Stylesheets are served from `/theme/ds/a|b|c` and linked only while that design is active.
- Owner-only picker in the main app shell when the flag is on. Employee and contractor shells do not mount the picker. Their frames still honor `data-pf-ds`.
- V9/V10 structural chrome is not mounted while a design system is active. The stored design cookie is not rewritten.
- Modern, premium, V9, and V10 token selectors are gated so they do not override an active design system. Classic is not gated.

## Not claimed

This pass does not fork business screens. Screens that already use `--pf-*` inherit the three palettes, density, and shell treatments. Screens with hardcoded colors are not individually restyled. Performance, memory, field INP, and physical-device checks are not run. No production flag is set.
