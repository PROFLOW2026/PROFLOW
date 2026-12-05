# Design system rollback

The fourth axis is local until a later production approval. It is not a data migration.

## Turn the new designs off

1. Set `NEXT_PUBLIC_ENABLED_DS` empty (or remove it) and restart the local server.
2. Set the cookie `pf-ui-ds=off`, or choose Off in the owner picker while the flag is still on.

An empty flag forces Off even if the cookie says `a`, `b`, or `c`. The document then does not request `/theme/ds/a`, `/theme/ds/b`, or `/theme/ds/c`.

Current, V9, and V10 stay on their existing cookies (`pf-ui-design`, `pf-ui-style`, `pf-ui-theme`). Switching the new axis does not write those cookies and does not write user metadata.

## What this does not do

No SQL. No permission change. No production deploy. Engine canvases stay on the existing renderer.
