import type { Boq, BoqLine, ElectricalCategory, TakeoffEdit } from './contracts';
import { disciplineLabel } from './discipline-profile';

export type UnifiedMemberInput = {
  readonly analysisId: string;
  readonly included: boolean;
  readonly building?: string;
  readonly floor?: string;
  readonly area?: string;
  readonly repeat?: number;
  readonly repeatFloors?: readonly string[];
};

export type UnifiedPlanLine = {
  readonly typeKey: string | null;
  readonly label: string;
  readonly unit: string;
  readonly category: ElectricalCategory;
  readonly lineKind: BoqLine['lineKind'];
  readonly quantity: number;
  readonly excluded: boolean;
  readonly verified: boolean;
  readonly detectionIds: readonly string[];
  readonly sourceMultiplier?: number;
};

/** One existing analysis, as already counted. The composer never changes these quantities. */
export type UnifiedPlanInput = {
  readonly analysisId: string;
  readonly fileName: string;
  readonly fileSha: string | null;
  readonly fileKind: 'pdf' | 'dwg' | 'dxf' | null;
  readonly plannerKey: string;
  readonly officeName: string | null;
  readonly status: string;
  readonly approved: boolean;
  readonly counted: number;
  readonly needsReview: number;
  readonly updatedAtIso: string;
  readonly nested: boolean;
  readonly included: boolean;
  readonly building: string;
  readonly floor: string;
  readonly area: string;
  readonly repeat: number;
  readonly repeatFloors: readonly string[];
  readonly lines: readonly UnifiedPlanLine[];
  /** Absent on older callers. Those plans stay electrical. */
  readonly discipline?: string;
};

export type UnifiedPlanView = {
  readonly analysisId: string;
  readonly fileName: string;
  readonly plannerKey: string;
  readonly officeName: string | null;
  readonly trade: string;
  readonly building: string;
  readonly floor: string;
  readonly area: string;
  readonly repeat: number;
  readonly repeatFloors: string[];
  readonly status: string;
  readonly approved: boolean;
  readonly counted: number;
  readonly needsReview: number;
  readonly included: boolean;
  readonly blockedReason: string | null;
};

const EMPTY_BREAKDOWN = { high: 0, medium: 0, low: 0, unclassified: 0, userAdded: 0, userConfirmed: 0 };

export function unifiedMembersFromEdits(edits: readonly TakeoffEdit[]): { active: boolean; members: UnifiedMemberInput[] } {
  let active = false;
  let members: UnifiedMemberInput[] = [];
  for (const edit of edits) {
    if (edit.op !== 'set_unified_members') continue;
    active = true;
    members = edit.members.map((member) => ({
      analysisId: member.analysisId,
      included: member.included,
      building: member.building,
      floor: member.floor,
      area: member.area,
      repeat: member.repeat,
      repeatFloors: member.repeatFloors,
    }));
  }
  return { active, members };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function stemOf(fileName: string): string {
  return fileName.trim().toLowerCase().replace(/\.[a-z0-9]{1,5}$/i, '');
}

function revisionKeyOf(fileName: string): string {
  return stemOf(fileName)
    .replace(/[\s_-]*(rev(ision)?|רוויזיה|רויזיה|\br)\s*[\d.]*$/i, '')
    .replace(/[\s_-]+$/g, '');
}

function blank(value: string): string {
  return value.trim();
}

/**
 * Roll existing plan quantities into one document.
 * A repeat multiplies only this document. Source lines are not edited.
 * Certain duplicates are left out of the total. A possible overlap is only a warning.
 */
export function composeUnifiedBoq(plans: readonly UnifiedPlanInput[]): {
  boq: Boq;
  plans: UnifiedPlanView[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const blocked = new Map<number, string>();
  const seenIds = new Map<string, number>();

  plans.forEach((plan, index) => {
    if (!plan.included) return;
    const first = seenIds.get(plan.analysisId);
    if (first != null) {
      blocked.set(index, 'duplicate_analysis');
      return;
    }
    seenIds.set(plan.analysisId, index);
    if (plan.nested) blocked.set(index, 'nested');
  });

  const included = plans
    .map((plan, index) => ({ plan, index }))
    .filter((row) => row.plan.included && !blocked.has(row.index));
  for (let i = 0; i < included.length; i += 1) {
    const left = included[i];
    if (!left) continue;
    for (let j = i + 1; j < included.length; j += 1) {
      const right = included[j];
      if (!right || blocked.has(left.index) || blocked.has(right.index)) continue;
      const reason = certainDuplicate(left.plan, right.plan);
      if (reason) {
        const older = left.plan.updatedAtIso <= right.plan.updatedAtIso ? left : right;
        blocked.set(older.index, reason);
        continue;
      }
      const unsure = uncertainPlanOverlap(left.plan, right.plan);
      if (unsure === 'dwg_pdf_same_sheet') {
        warnings.push(`${left.plan.fileName} ו-${right.plan.fileName} חולקים שם גיליון, אחד DWG ואחד PDF. שתיהן נספרות עד שתסיר אחת.`);
      } else if (unsure === 'same_name') {
        warnings.push(`${left.plan.fileName} ו-${right.plan.fileName} חולקים שם קובץ. הזהות אינה ודאית, ולכן שתיהן נספרות.`);
      } else if (unsure === 'revision') {
        warnings.push(`${left.plan.fileName} ו-${right.plan.fileName} נראות כמו רוויזיות. הזהות אינה ודאית, ולכן שתיהן נספרות.`);
      }
      const leftDiscipline = left.plan.discipline || 'electrical';
      const rightDiscipline = right.plan.discipline || 'electrical';
      if (leftDiscipline !== rightDiscipline && (stemOf(left.plan.fileName) === stemOf(right.plan.fileName) || revisionKeyOf(left.plan.fileName) === revisionKeyOf(right.plan.fileName))) {
        warnings.push(`${left.plan.fileName} ו-${right.plan.fileName} נותחו במקצועות שונים. הזהות אינה ודאית, ולכן שתיהן נספרות.`);
      }
    }
  }

  for (const left of included) {
    if (blocked.has(left.index)) continue;
    for (const right of included) {
      if (right.index === left.index || blocked.has(right.index)) continue;
      const floors = new Set(left.plan.repeatFloors.map((floor) => floor.trim()).filter(Boolean));
      if (right.plan.floor && floors.has(right.plan.floor)) {
        warnings.push(`הקומה «${right.plan.floor}» כלולה גם במכפיל של ${left.plan.fileName} וגם בתוכנית נפרדת. שתי הכמויות נשארו עד שתסיר אחת מהן.`);
      }
    }
  }
  const floorKeys = new Map<string, string>();
  for (const row of included) {
    if (blocked.has(row.index) || !row.plan.floor) continue;
    const key = `${row.plan.building}\n${row.plan.floor}`;
    const previous = floorKeys.get(key);
    if (previous && previous !== row.plan.fileName) {
      warnings.push(`«${row.plan.floor}» מופיעה ביותר מתוכנית אחת (${previous}, ${row.plan.fileName}). הכמויות לא אוחדו אוטומטית.`);
    } else if (!previous) {
      floorKeys.set(key, row.plan.fileName);
    }
  }

  const counted = included.filter((row) => !blocked.has(row.index)).map((row) => row.plan);
  const groups = new Map<string, BoqLine>();
  for (const plan of counted) {
    if (!plan.approved) {
      warnings.push(`${plan.fileName} עדיין לא אושר. הכמות שלו זמנית.`);
    }
    if (plan.status === 'processing' || plan.status === 'failed' || plan.status === 'missing') {
      warnings.push(`${plan.fileName} עדיין בלי תוצאת ניתוח. אין ממנו כמות בכתב.`);
    }
    if (plan.repeat > 1 && plan.lines.some((line) => (line.sourceMultiplier ?? 1) > 1)) {
      warnings.push(`${plan.fileName} כבר כולל מכפיל בתוך הניתוח, ובנוסף הוגדר מכפיל בכתב המאוחד. בדוק שלא נספר פעמיים.`);
    }
    const repeat = plan.repeat > 0 ? plan.repeat : 1;
    for (const line of plan.lines) {
      if (line.excluded || line.quantity <= 0) continue;
      const separate = line.typeKey == null;
      const discipline = plan.discipline || 'electrical';
      const key = separate
        ? `open|${plan.analysisId}|${line.label}|${line.unit}|${line.detectionIds.join(',')}`
        : `${discipline}|${line.lineKind}|${line.typeKey}|${line.unit}|${plan.building}|${plan.floor}|${plan.area}`;
      const measured = round2(line.quantity);
      const total = round2(measured * repeat);
      const source = {
        analysisId: plan.analysisId,
        fileName: plan.fileName,
        building: plan.building || null,
        floor: plan.floor || null,
        area: plan.area || null,
        measured,
        repeat,
        total,
        approved: plan.approved,
      };
      const current = groups.get(key);
      if (!current) {
        groups.set(key, {
          key,
          typeKey: line.typeKey,
          label: line.label,
          category: line.category,
          lineKind: line.lineKind,
          unit: line.unit,
          quantity: total,
          measuredQuantity: measured,
          multiplier: repeat,
          symbolCount: line.detectionIds.length,
          floor: plan.floor || null,
          areaId: plan.area || null,
          ruleId: null,
          detectionIds: line.detectionIds.map((id) => `${plan.analysisId}:${id}`),
          sources: [source],
          breakdown: EMPTY_BREAKDOWN,
          verified: plan.approved && line.verified,
          excluded: false,
        });
        continue;
      }
      current.quantity = round2(current.quantity + total);
      current.measuredQuantity = round2((current.measuredQuantity ?? 0) + measured);
      current.sources = [...(current.sources ?? []), source];
      current.detectionIds = [...current.detectionIds, ...sourceIds(plan.analysisId, line.detectionIds)];
      if (current.multiplier !== repeat) current.multiplier = undefined;
      if (!plan.approved || !line.verified) current.verified = false;
    }
  }

  const pending = counted.some((plan) => !plan.approved || plan.status === 'processing' || plan.status === 'missing' || plan.status === 'failed');
  const needsReview = counted.reduce((sum, plan) => sum + plan.needsReview, 0) + (pending ? 1 : 0);
  const views: UnifiedPlanView[] = plans.map((plan, index) => ({
    analysisId: plan.analysisId,
    fileName: plan.fileName,
    plannerKey: plan.plannerKey,
    officeName: plan.officeName,
    trade: disciplineLabel(plan.discipline),
    building: plan.building,
    floor: plan.floor,
    area: plan.area,
    repeat: plan.repeat,
    repeatFloors: [...plan.repeatFloors],
    status: plan.status,
    approved: plan.approved,
    counted: plan.counted,
    needsReview: plan.needsReview,
    included: plan.included,
    blockedReason: blocked.get(index) ?? null,
  }));
  for (const view of views) {
    if (view.blockedReason === 'duplicate_analysis') warnings.push(`${view.fileName} נבחר פעמיים. נספר פעם אחת.`);
    if (view.blockedReason === 'same_file') warnings.push(`${view.fileName} הוא אותו קובץ שכבר נכלל. הוא לא נספר שוב.`);
    if (view.blockedReason === 'nested') warnings.push(`${view.fileName} הוא כתב מאוחד אחר ולא נוסף לתוך הכתב.`);
  }

  return {
    plans: views,
    warnings,
    boq: {
      lines: [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'he') || a.key.localeCompare(b.key, 'en')),
      unclassifiedCount: [...groups.values()].filter((line) => line.typeKey == null).length,
      needsReviewCount: needsReview,
      completeness: {
        sheetsTotal: counted.length,
        sheetsFullyAnalyzed: counted.filter((plan) => plan.approved).length,
        partialSheets: [],
        skippedSheets: [],
        xrefsMissing: [],
        scaleUnverifiedSheets: [],
      },
      warnings,
      state: 'draft',
      counting: {
        countedTotal: counted.reduce((sum, plan) => sum + plan.counted, 0),
        countedBySource: { pdf: 0, dwg: 0, manual: 0, merged: 0 },
        excluded: { legendZone: 0, pdfOnly: 0, hiddenLayersOnSheets: 0 },
        twinsCollapsed: 0,
      },
    },
  };
}

function sourceIds(analysisId: string, ids: readonly string[]): string[] {
  return ids.map((id) => `${analysisId}:${id}`);
}

function certainDuplicate(a: UnifiedPlanInput, b: UnifiedPlanInput): string | null {
  if (a.fileSha && b.fileSha && a.fileSha === b.fileSha) return 'same_file';
  return null;
}

/** Same name or a revision-like name is not proof that two drawings are the same sheet. */
export function uncertainPlanOverlap(a: UnifiedPlanInput, b: UnifiedPlanInput): string | null {
  if (a.fileSha && b.fileSha && a.fileSha === b.fileSha) return null;
  const stemA = stemOf(a.fileName);
  const stemB = stemOf(b.fileName);
  if (stemA && stemA === stemB && a.fileKind && b.fileKind && a.fileKind !== b.fileKind) return 'dwg_pdf_same_sheet';
  if (stemA && stemA === stemB) return 'same_name';
  const revA = revisionKeyOf(a.fileName);
  const revB = revisionKeyOf(b.fileName);
  if (revA && revA === revB && stemA !== stemB) return 'revision';
  return null;
}

export function blankLabel(value: string | undefined): string {
  return blank(value ?? '');
}

export type UnifiedPdfLine = {
  readonly label: string;
  readonly category: string;
  readonly unit: string;
  readonly quantity: number;
  readonly floor?: string;
  readonly area?: string;
  readonly status: string;
};

export function unifiedPdfSubtitle(lines: readonly BoqLine[]): string | undefined {
  const plans = new Map<string, string>();
  for (const line of lines) {
    for (const source of line.sources ?? []) plans.set(source.analysisId, source.fileName);
  }
  const names = [...plans.values()];
  return names.length > 0 ? `תוכניות: ${names.join(', ')}` : undefined;
}

/** One PDF row per source, with the multiplier in the status. Not a warning. */
export function unifiedPdfLines(lines: readonly BoqLine[]): UnifiedPdfLine[] {
  const out: UnifiedPdfLine[] = [];
  for (const line of lines) {
    if (line.excluded) continue;
    const sources = line.sources ?? [];
    if (sources.length === 0) {
      out.push({
        label: line.label,
        category: line.category,
        unit: line.unit,
        quantity: line.quantity,
        floor: line.floor ?? undefined,
        area: line.areaId ?? undefined,
        status: line.verified ? 'מאושר' : 'טיוטה',
      });
      continue;
    }
    for (const source of sources) {
      const multiplier = source.repeat === 1 ? '' : `${source.measured} x ${source.repeat} = `;
      out.push({
        label: line.label,
        category: line.category,
        unit: line.unit,
        quantity: source.total,
        floor: source.floor ?? undefined,
        area: source.area ?? undefined,
        status: `${multiplier}${source.total} ${source.approved ? 'מאושר' : 'זמני'} ${source.fileName}`.trim(),
      });
    }
  }
  return out;
}
