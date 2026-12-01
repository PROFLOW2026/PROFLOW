/**
 * Desktop takeoff workspace height.
 * Restored from `100dvh-11rem` (that extra 2rem double-counted the in-workspace action bar
 * after it moved into this box). Mobile keeps auto height so the page can scroll.
 */
export const TAKEOFF_WORKSPACE_LG_HEIGHT_CLASS = 'lg:h-[calc(100dvh-8rem)]' as const;
export const TAKEOFF_WORKSPACE_LG_MAX_HEIGHT_CLASS = 'lg:max-h-[calc(100dvh-8rem)]' as const;

/** Mobile plan pane: use available viewport height; do not cap at 32rem. */
export const TAKEOFF_PLAN_PANE_MOBILE_HEIGHT_CLASS = 'max-lg:h-[70dvh]' as const;
