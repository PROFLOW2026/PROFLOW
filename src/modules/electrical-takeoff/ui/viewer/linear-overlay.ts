import {
  rollbackDisablesSilentProduce,
  type CompletenessSnapshot,
} from '../../domain/produce-fail-closed';

/**
 * Rollback switch for the DWG length overlay.
 * Marks and the WASM camera stay up when this is false or when a stroke throws.
 */
export const LINEAR_OVERLAY_ENABLED = true;

const OVERLAY_ROLLBACK_BASE: CompletenessSnapshot = {
  technical: 'green',
  identification: 'green',
  classification: 'green',
  quantities: 'green',
  autoConfirmEligible: 'green',
  finalProduce: 'green',
  conversionIntegrity: 'ok',
  linearIngestEnabled: true,
  templateRequiresLengths: false,
  autoConfirmEnabled: false,
};

export function linearOverlayVisible(input: {
  featureEnabled: boolean;
  drawFailed: boolean;
  userHidden: boolean;
}): boolean {
  if (!LINEAR_OVERLAY_ENABLED || input.drawFailed || input.userHidden) return false;
  const rolledBack = rollbackDisablesSilentProduce({
    featureDisabled: 'linear',
    snapshot: {
      ...OVERLAY_ROLLBACK_BASE,
      linearIngestEnabled: input.featureEnabled,
      templateRequiresLengths: !input.featureEnabled,
    },
  });
  return input.featureEnabled && !rolledBack;
}

export type LinearOverlayStroke = {
  readonly id?: string;
  readonly points: readonly (readonly [number, number])[];
  readonly highlighted?: boolean;
};

export type LinearOverlayCanvas = {
  beginPath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  stroke: () => void;
};

/**
 * Draw length polylines. A throw hides the overlay and leaves the caller’s marks in place.
 * Empty input draws nothing.
 */
export function strokeLinearOverlay(
  ctx: (LinearOverlayCanvas & {
    strokeStyle?: string | CanvasGradient | CanvasPattern;
    lineWidth?: number;
  }) | null,
  linear: readonly LinearOverlayStroke[],
  toScreen: (x: number, y: number) => [number, number] | null,
  palette?: { defaultStroke?: string; highlightStroke?: string; baseWidth?: number },
): 'drawn' | 'hidden' {
  if (!ctx) return 'hidden';
  const defaultStroke = palette?.defaultStroke ?? 'rgba(14, 165, 233, 0.92)';
  const highlightStroke = palette?.highlightStroke ?? 'rgba(234, 88, 12, 0.95)';
  const baseWidth = palette?.baseWidth ?? 2;
  try {
    for (const item of linear) {
      if (item.points.length < 2) continue;
      const screen: [number, number][] = [];
      for (const [x, y] of item.points) {
        const point = toScreen(x, y);
        if (!point) {
          screen.length = 0;
          break;
        }
        screen.push(point);
      }
      if (screen.length < 2) continue;
      ctx.strokeStyle = item.highlighted ? highlightStroke : defaultStroke;
      ctx.lineWidth = item.highlighted ? baseWidth + 1.5 : baseWidth;
      ctx.beginPath();
      const first = screen[0];
      if (!first) continue;
      ctx.moveTo(first[0], first[1]);
      for (const point of screen.slice(1)) ctx.lineTo(point[0], point[1]);
      ctx.stroke();
    }
    return 'drawn';
  } catch {
    return 'hidden';
  }
}
