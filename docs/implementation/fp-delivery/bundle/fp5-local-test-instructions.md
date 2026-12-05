# FP5 — local design-system (DS) validation

How to turn the fourth axis (Off / A / B / C) on locally, switch variants, and validate without treating Windows `next build` as a release artifact.

## Enable the DS axis

1. Copy env template if needed: `.env.example` → `.env.local`.
2. Set a **non-empty** flag (value is only “on/off”, not which design):

   ```env
   NEXT_PUBLIC_ENABLED_DS=1
   ```

3. Restart the dev server (`npm run dev` or your usual command). `NEXT_PUBLIC_*` is baked at startup.

**Off everywhere:** set `NEXT_PUBLIC_ENABLED_DS=""` or remove the line → `isDsFlagEnabled()` is false, cookie `a|b|c` is ignored, no `/theme/ds/*` link. See `docs/implementation/ds-rollback.md`.

## Choose Off / A / B / C in the browser

| Mechanism | Details |
|-----------|---------|
| Cookie | `pf-ui-ds` = `off` \| `a` \| `b` \| `c` (invalid → `off` while flag is on) |
| Owner picker | Main app only, signed in as **owner**, when the flag is on — top bar / user menu |
| Multi-tab | BroadcastChannel `pf-ui-ds` (see `ds-broadcast-sync` unit test) |

Employees and contractors: frames still get `data-pf-ds` / region CSS; they do **not** get the picker.

## Quick checks while browsing

- **Document:** `<html data-pf-ds="a|b|c|off">` and, when DS ≠ off, no V9/V10 structural landmark chrome beside the real page (product frame test covers this).
- **Network:** DS off → no request to `/theme/ds/a` (etc.). DS on → one sheet for the active id.
- **Regions:** product shell exposes `data-pf-region` on `DesignProductFrame` for language/region CSS (`ds-region-from-path` tests).

## Automated checks (no E2E required for FP5 gate)

```bash
npx tsc --noEmit -p .
npx vitest run --project unit tests/unit/theme tests/unit/ui/fp2-primitive-attrs.test.ts
```

Log and counts: `docs/implementation/fp-agent-logs/ag-qa.md`.

Optional eslint on touched test files only.

## What local validation is *not*

| Activity | Note |
|----------|------|
| `next build` on **Windows** | Not the production deploy artifact (bad symlinks / paths). |
| Production deploy | Only via Linux/Docker prebuilt script after explicit Owner approval — `docs/deployment.md`, `.cursor/rules/production-deployment.mdc`. |
| Playwright DS matrix | Run separately when requested; not required for the unit gate above. |
| SQL / migrations | Separate Owner approval always. |

## Rollback

1. Empty `NEXT_PUBLIC_ENABLED_DS` and restart dev.
2. Cookie `pf-ui-ds=off` or picker **Off**.

Theme (`pf-ui-theme`), style (`pf-ui-style`), and Current/V9/V10 (`pf-ui-design`) cookies are unchanged by DS switching.