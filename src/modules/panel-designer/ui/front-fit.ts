/** Natural size of one module and one rail. Rail count never changes this ratio. */
export const FRONT_MODULE_PX = 52;
export const FRONT_RAIL_PX = 112;
/** Label row plus the gap under each rail. */
export const FRONT_RAIL_CHROME = 26;
/** Horizontal and vertical padding inside the front pane, plus a pixel of slack. */
export const FRONT_PAD = 20;

/** natural keeps a working size. width fills the pane width. window also fits the pane height. */
export type FrontFit = 'natural' | 'width' | 'window';

export function fittedFrontMetrics(
  box: { width: number; height: number },
  modules: number,
  rails: number,
  zoom = 1,
  fit: FrontFit = 'natural',
): { modulePx: number; railPx: number } {
  const safeModules = Math.max(1, modules);
  const safeRails = Math.max(1, rails);
  const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const ratio = FRONT_RAIL_PX / FRONT_MODULE_PX;
  if (box.width < 40) {
    return { modulePx: FRONT_MODULE_PX * factor, railPx: FRONT_RAIL_PX * factor };
  }
  const innerW = Math.max(1, box.width - FRONT_PAD);
  const widthScale = innerW / (safeModules * FRONT_MODULE_PX);
  let fitScale = fit === 'width' ? widthScale : Math.min(1, widthScale);
  if (fit === 'window' && box.height >= 80) {
    const innerH = Math.max(1, box.height - FRONT_PAD - safeRails * FRONT_RAIL_CHROME);
    fitScale = Math.min(fitScale, innerH / (safeRails * FRONT_RAIL_PX));
  }
  const scale = Math.max(0.05, Math.min(fitScale, 4)) * factor;
  return { modulePx: FRONT_MODULE_PX * scale, railPx: FRONT_MODULE_PX * scale * ratio };
}
