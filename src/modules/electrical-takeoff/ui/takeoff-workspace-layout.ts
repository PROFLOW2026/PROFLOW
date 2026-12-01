/**
 * Desktop takeoff workspace size.
 *
 * Do not use `h-full` / `max-h-full` here. AppShell → main → DesignProductFrame
 * never sets an explicit height, so percentage height collapses to content
 * (~toolbar + ~130px canvas). The previous working viewers used an explicit
 * `dvh` height and `flex-none`, and allowed the page to scroll.
 *
 * Drawing pane min-height is 42rem (672px) so the CAD canvas stays near 600px
 * after the in-pane zoom/sheet bar. Workspace min-height is 56rem so the action
 * bar cannot eat the drawing. No max-height: shrinking to fit the window is
 * what made the viewer 210px.
 */
export const TAKEOFF_WORKSPACE_LG_HEIGHT_CLASS = 'lg:h-[calc(100dvh-6rem)]' as const;
export const TAKEOFF_WORKSPACE_LG_MIN_HEIGHT_CLASS = 'lg:min-h-[56rem]' as const;

/** Plan/BOQ column: large rectangle; page scroll is acceptable. */
export const TAKEOFF_PLAN_PANE_LG_MIN_HEIGHT_CLASS = 'lg:min-h-[42rem]' as const;

/** Mobile plan pane: use available viewport height; do not cap at 32rem. */
export const TAKEOFF_PLAN_PANE_MOBILE_HEIGHT_CLASS = 'max-lg:h-[70dvh]' as const;
