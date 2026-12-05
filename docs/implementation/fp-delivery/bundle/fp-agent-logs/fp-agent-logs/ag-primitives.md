# AG-PRIMITIVES — FP2 token/slot wiring log

Agent: **AG-PRIMITIVES**  
Scope: `src/components/ui/**`, display pattern `money-text`, focused unit tests.

## Convention

| Attribute | Purpose |
|-----------|---------|
| `data-pf-primitive` | Stable component kind for Design A/B/C CSS |
| `data-pf-slot="control"` | Interactive control (buttons, inputs, menu items, triggers) |
| `data-pf-block` | Title, description, actions, meta, header, error regions |

Portal surfaces (`dropdown`, `popover`, `tooltip`, `dialog`, `sheet`, `select` list) use existing `var(--pf-*)` tokens only — no V9 hardcoded palette.

## Checklist — `src/components/ui/`

| File | Status | Notes |
|------|--------|-------|
| `alert.tsx` | **wired** | `primitive=alert`, blocks title/description |
| `badge.tsx` | **wired** | `primitive=badge` |
| `breadcrumbs.tsx` | **wired** | `primitive=breadcrumb` |
| `button.tsx` | **wired** | (prior) `primitive=button`, `slot=control`, `aria-busy` / `data-loading` preserved |
| `card.tsx` | **wired** | (prior) `primitive=card`; added `block=actions` on footer |
| `checkbox.tsx` | **wired** | `primitive=checkbox`, `slot=control` |
| `collapsible-section.tsx` | **wired** | `primitive=collapsible`, control + title/actions blocks |
| `confirm-payment-button.tsx` | **skipped** | Composite dialog; uses wired dialog/field/input/button |
| `contextual-back-link.tsx` | **skipped** | Nav link wrapper, not a DS primitive |
| `contextual-info.tsx` | **wired** | `slot=control` on info trigger |
| `dialog.tsx` | **wired** | (prior) `primitive=dialog` on content; blocks header/title/description/actions; close `slot=control` |
| `dropdown-menu.tsx` | **wired** | `primitive=dropdown` on content/sub-content; trigger/items `slot=control`; label `block=title` |
| `empty-state.tsx` | **wired** | (prior) `primitive=empty`; blocks title/description/actions |
| `field.tsx` | **wired** | `primitive=field`, blocks description/error |
| `input.tsx` | **wired** | (prior) `primitive=input`, `slot=control` |
| `label.tsx` | **wired** | `primitive=label` |
| `page-header.tsx` | **wired** | (prior) blocks + `primitive=page-header` |
| `pagination.tsx` | **wired** | `primitive=pagination` |
| `password-input.tsx` | **wired** | Inherits input attrs; visibility toggle `slot=control` |
| `pending-chrome-link.tsx` | **skipped** | App chrome; existing `data-pf-slot=bottom-nav-item` |
| `popover.tsx` | **wired** | `primitive=popover` on content; trigger `slot=control` |
| `prefetch-on-intent-link.tsx` | **skipped** | Thin Next link helper |
| `pressable.ts` | **skipped** | Class-name utilities only |
| `query-pagination.tsx` | **wired** | `primitive=pagination`, nav `block=actions` |
| `scroll-to-top.tsx` | **wired** | FAB `slot=control` (no primitive — not in FP matrix) |
| `section-nav-link.tsx` | **skipped** | Workspace nav; `data-pf-slot=tab` (prior) |
| `section-nav-target.ts` | **skipped** | Scroll/hash logic only |
| `select.tsx` | **wired** | Root + portal `primitive=select`; trigger (prior) `input`+`control`; items `slot=control` |
| `separator.tsx` | **wired** | `primitive=separator` |
| `sheet.tsx` | **wired** | (prior) `primitive=sheet`; blocks + close `slot=control` |
| `skeleton.tsx` | **wired** | `primitive=skeleton` |
| `spinner.tsx` | **wired** | `primitive=spinner` |
| `status-badge.tsx` | **skipped** | Delegates to `Badge` |
| `status-toast.tsx` | **wired** | `primitive=toast` on host (+ prior `data-pf-status-toast`) |
| `submit-button.tsx` | **skipped** | Delegates to `Button` |
| `switch.tsx` | **wired** | `primitive=switch`, `slot=control` |
| `table.tsx` | **wired** | (prior) `primitive=table`, `slot=table-shell` |
| `tabs.tsx` | **wired** | `primitive=tabs` on root; trigger `slot=tab`; content `slot=tab-panel` |
| `textarea.tsx` | **wired** | (prior) `primitive=input`, `slot=control` |
| `toast.tsx` | **wired** | `primitive=toast` per toast item |
| `tooltip.tsx` | **wired** | `primitive=tooltip` on content; trigger `slot=control` |

## Patterns

| File | Status | Notes |
|------|--------|-------|
| `patterns/money-text.tsx` | **wired** | `primitive=money` (display token; requires client locale at runtime) |

## Tests

| File | Status |
|------|--------|
| `tests/unit/ui/fp2-primitive-attrs.test.ts` | **added** | SSR markup asserts key `data-pf-*` attributes |

## Files changed (this pass)

`alert.tsx`, `badge.tsx`, `breadcrumbs.tsx`, `card.tsx`, `checkbox.tsx`, `collapsible-section.tsx`, `contextual-info.tsx`, `dialog.tsx`, `dropdown-menu.tsx`, `empty-state.tsx`, `field.tsx`, `label.tsx`, `pagination.tsx`, `password-input.tsx`, `popover.tsx`, `query-pagination.tsx`, `scroll-to-top.tsx`, `select.tsx`, `separator.tsx`, `sheet.tsx`, `skeleton.tsx`, `spinner.tsx`, `status-toast.tsx`, `switch.tsx`, `tabs.tsx`, `toast.tsx`, `tooltip.tsx`, `patterns/money-text.tsx`, `tests/unit/ui/fp2-primitive-attrs.test.ts`, this log.