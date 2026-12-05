# AG-QA-ISOLATION — FP5 DS isolation & state tests

**Agent:** AG-QA-ISOLATION  
**Date:** 2025-12-05  
**Scope:** `tests/unit/theme/**`, `tests/unit/ui/fp2-primitive-attrs.test.ts`, docs only (no product modules).

## Added / strengthened

| File | Tests | What it locks |
|------|------:|---------------|
| `tests/unit/theme/design-product-frame.test.tsx` | 4 | `data-pf-region` while DS is on; V9/V10 body landmarks + structural chrome only when `ds === 'off'` |
| `tests/unit/theme/ds-stylesheet-path.test.ts` | 2 | `dsStylesheetPath('off')` → `null`; `/theme/ds/{a,b,c}` when active |
| `tests/unit/theme/ds-picker-policy.test.ts` | 3 | `DsPicker` exists; main shell `showDsPicker = isDsFlagEnabled() && owner`; employee/contractor trees do not import picker |

## Re-verified (existing, still passing)

| File | Tests |
|------|------:|
| `tests/unit/theme/ds-isolation.test.ts` | 11 |
| `tests/unit/theme/ds-invalid-off.test.ts` | 2 |
| `tests/unit/theme/ds-off-zero-download.test.ts` | 2 |
| `tests/unit/theme/ds-broadcast-sync.test.tsx` | 2 |
| `tests/unit/theme/ds-motion-guard.test.ts` | 2 |
| `tests/unit/theme/ds-region-from-path.test.ts` | 4 |
| `tests/unit/theme/ds-ac-structural.test.ts` | 2 |
| `tests/unit/ui/fp2-primitive-attrs.test.ts` | 5 |

**FP5 DS isolation subset:** 11 files, **39 tests** (table above).

## Full theme + FP2 primitive gate (same command)

```bash
npx vitest run --project unit tests/unit/theme tests/unit/ui/fp2-primitive-attrs.test.ts
```

**Result (2026-12-05, local, post-integrate):** **20** test files, **85** tests passed, **0** failed.  
Duration ~4s (Windows, Vitest 4.1.10). Includes A/B/C structural markers after critique follow-up.

## Picker policy (documented, not E2E)

- Component: `src/shared/theme/ds/ds-picker.tsx`
- Mount: `src/components/shell/app-shell.tsx` → `TopBar` / `UserMenu` when `showDsPicker` is true
- Gate: `isDsFlagEnabled()` (any non-empty `NEXT_PUBLIC_ENABLED_DS`) **and** `shell.roleKeys.includes('owner')`
- Flag unit coverage: `ds-off-zero-download.test.ts` (`isDsFlagEnabled` empty/undefined → false)
- Employee / contractor route files under `src/app/[locale]/employee` and `contractor` must not import `ds-picker` (enforced by `ds-picker-policy.test.ts`)

## Not claimed

- Playwright / E2E (`ds-picker-restore`, matrix browse, physical device) — **not run**
- Production deploy, `next build` on Windows, SQL / migrations
- Lowered thresholds or skipped assertions

## Local manual DS

See `docs/implementation/fp5-local-test-instructions.md`.