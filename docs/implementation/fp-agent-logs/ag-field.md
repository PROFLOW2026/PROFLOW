# AG-FIELD — FP4 engine chrome hooks

**Agent:** AG-FIELD  
**Date:** 2025-12-05  
**Wave:** FP4 — DS chrome around frozen engines only (attributes; no engine logic).

## Goal

Expose stable `data-pf-region`, `data-pf-block`, `data-pf-slot`, and `data-pf-engine-island` landmarks on shared field chrome so Design A/B/C CSS can restyle toolbars, side rails, and workspace frames without touching CAD/takeoff workers, WebGL renderers, or live decode paths.

## Convention

| Attribute | Field chrome use |
|-----------|------------------|
| `data-pf-region="field"` | In-app plans, takeoff review, tools/view shell, infra workspace, in-app camera/marking |
| `data-pf-region="live"` | Public live share viewer root (`/live/[token]`) — aligned with `ds-region-from-path` |
| `data-pf-engine-island="classic"` | Canvas/video/plan math surfaces only; DS must not restyle inside |
| `data-pf-slot="viewer-toolbar"` | Viewer action rows (zoom, tools, CAD footer bar) |
| `data-pf-slot="viewer-side-panel"` | CAD layers drawer in `CadPreviewChrome` |
| `data-pf-slot="side-rail"` | Takeoff review BOQ/review/sheet column |
| `data-pf-slot="tabs-list"` | Takeoff side tab strip (infra tabs use wired `TabsList`) |
| `data-pf-block="actions"` | Workspace action bars, live controls, file-preview header |
| `data-pf-block="title"` | Infra workspace + BOQ measure headings |

## Hooks added (by surface)

### Plans / tools/view (`CadPreviewChrome`, file preview shell)

| File | Hooks |
|------|--------|
| `src/modules/external-storage/ui/cad/cad-preview-chrome.tsx` | `region=field`; `engine-island` around viewer children; `viewer-toolbar` footer; `viewer-side-panel` layers drawer |
| `src/modules/external-storage/ui/storage-file-preview-shell.tsx` | `region=field`; header `block=actions`; `engine-island` around viewer body (header can take DS tokens) |

Route wrappers for `tools/view` stay owned by surface agents; they mount these shared components.

### Takeoff review chrome

| File | Hooks |
|------|--------|
| `src/modules/electrical-takeoff/ui/takeoff-workspace.tsx` | `region=field` on workspace root; `block=actions` on action bar; `viewer-toolbar` on plan tools row; `side-rail` + `tabs-list` on review column; `engine-island` around DWG plan island only |
| `src/modules/electrical-takeoff/ui/viewer/plan-viewer.tsx` | `viewer-toolbar` on sheet header; `engine-island` on pan/zoom container |

Unchanged: detection, workers, `viewer-math`, canvas transforms, `TakeoffDwgPlan` internals, export domain.

### Infra workspace + camera

| File | Hooks |
|------|--------|
| `src/modules/infra-mapping/ui/infra-workspace.tsx` | `region=field`; `block=title` on `h2` (tabs already `data-pf-slot=tabs-list` via `TabsList`) |
| `src/modules/infra-mapping/ui/infra-camera.tsx` | `region=field`; `engine-island` on video; `block=actions` on shoot/stop bar |
| `src/modules/infra-mapping/ui/infra-marking-editor.tsx` | `region=field`; `viewer-toolbar` on mark tools; `engine-island` on canvas |
| `src/modules/infra-mapping/ui/live-remote-marking.tsx` | `region=field`; `block=actions` on remote control bar |

### Live public camera chrome

| File | Hooks |
|------|--------|
| `src/modules/infra-mapping/ui/live-share-viewer.tsx` | `region=live`; `engine-island` on video stage; `block=actions` on top-right chrome (zoom/fullscreen/leave) |

### BOQ field measure (chrome only)

| File | Hooks |
|------|--------|
| `src/modules/boq/ui/boq-measure-panel.tsx` | `region=field`; `block=title` |

Measure math / client canvas logic not edited.

## Engines intentionally untouched

- `src/modules/external-storage/ui/cad/pf-cad/**` (workers, `cad-webgl-renderer`, `pf-dwg-viewer` math)
- `src/modules/external-storage/ui/cad/pf-cad-v1/**`, `pf-cad-v3/**` engine trees
- `src/modules/electrical-takeoff/**` outside UI chrome listed above (domain, workers, detection, export)
- `src/modules/infra-mapping/ui/infra-video-player.tsx` / player decode internals
- `src/modules/infra-mapping/domain/**`, RLS, upload protocol
- No SQL, `package.json`, or worker image changes

## Three-surface note

Employee and contractor takeoff/infra/tools routes import the same components above; no per-surface copies. Contractor path redaction unchanged.

## Files changed (this pass)

`cad-preview-chrome.tsx`, `storage-file-preview-shell.tsx`, `takeoff-workspace.tsx`, `viewer/plan-viewer.tsx`, `infra-workspace.tsx`, `infra-camera.tsx`, `infra-marking-editor.tsx`, `live-remote-marking.tsx`, `live-share-viewer.tsx`, `boq-measure-panel.tsx`, this log.