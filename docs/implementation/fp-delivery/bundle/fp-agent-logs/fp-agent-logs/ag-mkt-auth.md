# AG-MKT-AUTH — Design A/B/C chrome markers (marketing & public auth)

**Agent:** AG-MKT-AUTH  
**Date:** 2025-12-05  
**Scope:** Chrome-only `data-pf-region` and `data-pf-block="title"` on marketing, auth, invites, onboarding, demo, legal, portal entry, live, and supplier RFQ surfaces. No auth logic, copy, or production DS flag changes.

## Goal

Public and pre-session routes participate in Design System region CSS and title typography hooks the same way signed-in product shells do via `DesignProductFrame`.

## Regions applied

| Surface | Region | Location |
|--------|--------|----------|
| Locale homepage (signed-out) | `marketing` | `src/app/[locale]/page.tsx` wrapper + `public-homepage.tsx` |
| Legal (terms, privacy) | `legal` | `legal-document-shell.tsx` |
| Setup (unconfigured env) | `auth` | `setup/page.tsx` |
| Onboarding | `auth` | `onboarding/page.tsx` (pre-existing) |
| Demo entry | `marketing` | `demo-entry-screen.tsx` |
| Live share viewer | `live` | `live/[token]/page.tsx` + `live-share-viewer.tsx` |
| Supplier RFQ (token) | `auth` | `supplier-rfq/[token]/page.tsx` |
| Main auth group | `auth` | `(auth)/layout.tsx` (pre-existing) |
| Employee public login / set-pin | `auth` | `employee/(public)/layout.tsx` |
| Contractor auth | `auth` | `contractor/(auth)/layout.tsx` (pre-existing); removed erroneous `contractor` region wrappers on auth pages |

## Title blocks (`data-pf-block="title"`)

Added or confirmed on primary page headings:

- Legal document `h1`
- Demo entry `h1`
- Supplier RFQ `h1`
- Employee login and set-pin forms
- Contractor sign-in, activate/reset, and forgot-password forms
- Pre-existing: main `(auth)` forms, onboarding `h1`, marketing hero `h1`, setup via `Alert` title primitive

## Three-surface parity

- Employee and contractor **public auth** both use layout-level `data-pf-region="auth"`; contractor auth pages no longer override with `contractor` (signed-in portal only).
- Portal routes under `src/app/[locale]/portal/**` remain `notFound()` — no render tree to mark.

## Intentionally unchanged

- Auth business logic, actions, and user-visible copy
- Production DS feature flags
- Contractor signed-in portal (`contractor` region on portal UI unchanged)
- Disabled `/portal/*` stub pages

## Files touched

- `src/app/[locale]/page.tsx`
- `src/app/[locale]/setup/page.tsx`
- `src/app/[locale]/demo/page.tsx`
- `src/app/[locale]/live/[token]/page.tsx`
- `src/app/[locale]/supplier-rfq/[token]/page.tsx`
- `src/app/[locale]/employee/(public)/layout.tsx`
- `src/app/[locale]/employee/(public)/login/page.tsx`
- `src/app/[locale]/employee/(public)/set-pin/page.tsx`
- `src/app/[locale]/contractor/(auth)/sign-in/page.tsx`
- `src/app/[locale]/contractor/(auth)/forgot-password/page.tsx`
- `src/app/[locale]/contractor/(auth)/reset-password/page.tsx`
- `src/app/[locale]/contractor/(auth)/activate/page.tsx`
- `src/modules/legal/ui/legal-document-shell.tsx`
- `src/modules/demo/ui/demo-entry-screen.tsx`
- `src/modules/infra-mapping/ui/live-share-viewer.tsx`
- `src/modules/employee-app/ui/employee-login-form.tsx`
- `src/modules/employee-app/ui/employee-set-pin-form.tsx`
- `src/modules/contractor-access/ui/contractor-auth-forms.tsx`

## Verification

- `data-pf-region` present on each owned public wrapper listed above.
- No `data-pf-region="contractor"` under `contractor/(auth)/*`.
- Live viewer portal root uses `live`, not `field`.