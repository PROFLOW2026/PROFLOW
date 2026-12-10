/** Natural size of one module and one rail before the pane shrinks them. */
export const FRONT_MODULE_PX = 52;
export const FRONT_RAIL_PX = 112;
/** Label row plus the gap under each rail. */
export const FRONT_RAIL_CHROME = 26;
/** Horizontal and vertical padding inside the front pane, plus a pixel of slack. */
export const FRONT_PAD = 20;

export function fittedFrontMetrics(
  box: { width: number; height: number },
  modules: number,
  rails: number,
  zoom = 1,
): { modulePx: number; railPx: number } {
  const safeModules = Math.max(1, modules);
  const safeRails = Math.max(1, rails);
  const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (box.width < 40) {
    return { modulePx: FRONT_MODULE_PX * factor, railPx: FRONT_RAIL_PX * factor };
  }
  const innerW = Math.max(1, box.width - FRONT_PAD);
  const widthFit = innerW / safeModules;
  let modulePx = Math.min(FRONT_MODULE_PX, widthFit) * factor;
  if (factor <= 1) modulePx = Math.min(modulePx, widthFit);
  let railPx = FRONT_RAIL_PX * factor;
  if (box.height >= 80) {
    const heightFit = (Math.max(1, box.height - FRONT_PAD) - safeRails * FRONT_RAIL_CHROME) / safeRails;
    const fittedRail = Math.max(40, heightFit);
    railPx = Math.min(FRONT_RAIL_PX, fittedRail) * factor;
    if (factor <= 1) railPx = Math.min(railPx, fittedRail);
  }
  return { modulePx, railPx };
}
