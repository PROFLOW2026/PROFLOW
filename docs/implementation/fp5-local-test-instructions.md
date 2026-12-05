# FP5 — local design-system (DS) acceptance

Original product acceptance remains in force. Unit tests alone do **not** close FP5.

## Enable the DS axis (local only)

1. In `.env.local` set:

   ```env
   NEXT_PUBLIC_ENABLED_DS=1
   ```

2. Restart the isolated local server. Prefer a free port (e.g. `3010`) so other services stay untouched.

**Off / rollback:** empty `NEXT_PUBLIC_ENABLED_DS` + restart; cookie `pf-ui-ds=off`. See `docs/implementation/ds-rollback.md`. Never enable the flag in Production without separate Owner approval.

## Choose Off / A / B / C

| Mechanism | Details |
|-----------|---------|
| Cookie | `pf-ui-ds` = `off` \| `a` \| `b` \| `c` |
| Owner picker | Main app, organization owner, flag on |
| Existing picker | Theme / Style / Current·V9·V10 — independent |
| Multi-tab | BroadcastChannel `pf-ui-ds` |

Employees/contractors inherit `data-pf-ds` without the DS picker.

## Required automated gates (FP5)

```bash
# Typecheck — raise heap on Windows if needed
$env:NODE_OPTIONS='--max-old-space-size=8192'
npm run typecheck

npm run lint
# Local build: prefer Linux/Docker project scripts when Windows next build is unsuitable as an artifact
npx vitest run --project unit
npx playwright test  # product suites covering six designs — see tests/e2e/
```

Also required for acceptance: product performance measurements, product screenshots/videos, coverage honesty (shell inheritance ≠ verified), independent critique after green FP5.

## Rollback

1. Empty `NEXT_PUBLIC_ENABLED_DS` and restart.
2. Cookie `pf-ui-ds=off` or picker Off.

Theme / Style / Design cookies are not rewritten by the DS axis.
