import { netAreaM2, polygonArea, straightDuctEnvelopeM2 } from './area-measure';
import type { Boq, BoqLine, SheetDto, TakeoffArea, TakeoffEdit } from './contracts';
import { sheetMultipliersFromEdits } from './sheet-multipliers';

export function areasAfterEdits(areas: readonly TakeoffArea[], edits: readonly TakeoffEdit[]): TakeoffArea[] {
  let next = [...areas];
  for (const edit of edits) {
    if (edit.op === 'upsert_area') next = next.filter((area) => area.id !== edit.area.id).concat(edit.area);
    if (edit.op === 'delete_area') next = next.filter((area) => area.id !== edit.areaId);
  }
  return next;
}

function emptyBreakdown(): BoqLine['breakdown'] {
  return { high: 0, medium: 0, low: 0, unclassified: 0, userAdded: 1, userConfirmed: 0 };
}

/**
 * Closed user regions become square-metre lines when the sheet scale is verified.
 * Open geometry, self-intersections and unknown scale stay out of the quantity.
 */
export function areaQuantityLines(
  areas: readonly TakeoffArea[],
  sheets: readonly SheetDto[],
  edits: readonly TakeoffEdit[],
  state: 'draft' | 'approved',
): { readonly lines: BoqLine[]; readonly warnings: string[] } {
  const warnings: string[] = [];
  const multipliers = sheetMultipliersFromEdits(edits);
  const openings = areas.filter((area) => area.role === 'opening');
  const lines: BoqLine[] = [];
  for (const area of areas) {
    if (area.role === 'opening') continue;
    const sheet = sheets.find((item) => item.sheetKey === area.sheetKey);
    const metersPerPx = sheet?.scale.verified ? sheet.scale.metersPerPreviewPx : null;
    const measured = polygonArea(area.polygon, metersPerPx, { close: true });
    if (measured.status === 'self_intersection') {
      warnings.push('פוליגון חותך את עצמו. השטח לא נכנס לכתב הכמויות.');
      continue;
    }
    if (measured.status !== 'ok' || measured.areaM2 == null) {
      warnings.push('שטח בלי קנה מידה מאומת נשאר לבדיקה ואינו נכנס לכתב הכמויות.');
      continue;
    }
    let openingM2 = 0;
    for (const opening of openings) {
      if (opening.parentAreaId !== area.id) continue;
      const hole = polygonArea(opening.polygon, metersPerPx, { close: true });
      if (hole.status !== 'ok' || hole.areaM2 == null) {
        warnings.push('פתח בלי גבול סגור לא הופחת מהשטח.');
        continue;
      }
      openingM2 += hole.areaM2;
    }
    const net = netAreaM2(measured.areaM2, openingM2);
    if ('status' in net) {
      warnings.push('שטח הפתחים גדול מהשטח הברוטו. השורה לא נסכמה.');
      continue;
    }
    const factor = multipliers.get(area.sheetKey) ?? 1;
    const floor = sheet?.floorLabel ?? null;
    lines.push({
      key: `area|${area.typeKey ?? 'null'}|${floor ?? ''}|${area.id}|area`,
      typeKey: area.typeKey ?? null,
      label: area.name,
      category: 'other',
      lineKind: 'area',
      unit: 'מ"ר',
      quantity: net.netM2 * factor,
      measuredQuantity: net.netM2,
      multiplier: factor === 1 ? undefined : factor,
      measureSource: area.source ?? 'user',
      floor,
      areaId: area.id,
      ruleId: 'area',
      detectionIds: [area.id],
      breakdown: emptyBreakdown(),
      verified: state === 'approved' && sheet?.scale.verified === true,
      excluded: false,
    });
  }
  return { lines, warnings };
}

export function withAreaQuantities(
  boq: Boq,
  areas: readonly TakeoffArea[],
  sheets: readonly SheetDto[],
  edits: readonly TakeoffEdit[],
): Boq {
  const measured = areaQuantityLines(areas, sheets, edits, boq.state);
  if (measured.lines.length === 0 && measured.warnings.length === 0) return boq;
  const warnings = new Set(boq.warnings);
  for (const warning of measured.warnings) warnings.add(warning);
  return { ...boq, lines: [...boq.lines, ...measured.lines], warnings: [...warnings] };
}

export function ductEnvelopeExampleM2(): { readonly rect: number | null; readonly round: number | null; readonly unknown: number | null } {
  return {
    rect: straightDuctEnvelopeM2({ shape: 'rect', widthM: 0.6, heightM: 0.4, lengthM: 10 }),
    round: straightDuctEnvelopeM2({ shape: 'round', diameterM: 0.5, lengthM: 10 }),
    unknown: straightDuctEnvelopeM2({ shape: 'transition' }),
  };
}
