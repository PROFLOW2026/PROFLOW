/**
 * Client-side edit application until `domain/edits.ts` (agent 3) is wired into the mock API.
 * Mirrors the append-only edit log described in contracts.ts.
 */
import type {
  AnalysisView,
  Boq,
  BoqLine,
  EffectiveDetection,
  TakeoffEdit,
  WorkerLinear,
} from '../../domain/contracts';
import { BOQ_WARNING_DRAFT, BOQ_WARNING_SCALE_UNVERIFIED } from '../../domain/boq-warnings';
import { computeBoq } from '../../domain/boq-engine';
import { applyLinearEdits, linearForBoq } from '../../domain/edits';
import { sheetsWithVerifiedScale } from '../../domain/linear';
import { areasAfterEdits, withAreaQuantities } from '../../domain/measurement-boq';
import { isUserExcludedFromBoq } from '../../domain/counting-policy';
import { devicesFromNote } from '../../domain/quantity-notes';

const deletedIds = new Set<string>();

function recomputeBoq(view: AnalysisView, detections: EffectiveDetection[]): Boq {
  const byType = new Map<string, { ids: string[]; devices: number; label: string; category: BoqLine['category'] }>();
  for (const d of detections) {
    if (deletedIds.has(d.id) || isUserExcludedFromBoq(d)) continue;
    const key = d.typeKey ?? '__unclassified__';
    const cat = view.catalog.find((c) => c.key === d.typeKey)?.category ?? 'unknown';
    const label = view.catalog.find((c) => c.key === d.typeKey)?.nameHe ?? 'לא מסווג';
    const row = byType.get(key) ?? { ids: [], devices: 0, label, category: cat };
    row.ids.push(d.id);
    row.devices += devicesFromNote(d.tagText);
    byType.set(key, row);
  }
  const lines: BoqLine[] = [...byType.entries()].map(([typeKey, row]) => ({
    key: `device_count|${typeKey}|null|null|default`,
    typeKey: typeKey === '__unclassified__' ? null : typeKey,
    label: row.label,
    category: row.category,
    lineKind: 'device_count',
    unit: "יח'",
    quantity: row.devices,
    symbolCount: row.ids.length,
    floor: null,
    areaId: null,
    ruleId: 'default',
    detectionIds: row.ids,
    breakdown: {
      high: row.ids.length,
      medium: 0,
      low: 0,
      unclassified: typeKey === '__unclassified__' ? row.ids.length : 0,
      userAdded: 0,
      userConfirmed: 0,
    },
    verified: false,
    excluded: false,
  }));
  const unclassifiedCount = detections.filter(
    (d) => !deletedIds.has(d.id) && !isUserExcludedFromBoq(d) && !d.typeKey,
  ).length;
  const needsReviewCount = detections.filter((d) => !deletedIds.has(d.id) && d.needsReview).length;
  return {
    ...view.boq,
    lines,
    unclassifiedCount,
    needsReviewCount,
    state: view.summary.status === 'approved' ? 'approved' : 'draft',
  };
}

function applyOne(base: EffectiveDetection[], edit: TakeoffEdit): EffectiveDetection[] {
  switch (edit.op) {
    case 'delete':
      deletedIds.add(edit.detectionId);
      return base;
    case 'restore':
      deletedIds.delete(edit.detectionId);
      return base;
    case 'reclassify':
      return base.map((d) =>
        d.id === edit.detectionId
          ? {
              ...d,
              typeKey: edit.typeKey,
              origin: 'user_changed' as const,
              needsReview: edit.typeKey == null,
              reasons: edit.typeKey
                ? d.reasons.filter((r) => r !== 'unclassified' && r !== 'user_excluded')
                : ['unclassified', ...d.reasons.filter((r) => r !== 'unclassified' && r !== 'user_excluded')],
            }
          : d,
      );
    case 'save_legend':
      return base;
    case 'confirm':
      return base.map((d) => {
        if (!edit.detectionIds.includes(d.id)) return d;
        if (d.status === 'confirmed') return d;
        const actor = edit.actorType ?? 'user';
        if (d.reasons.includes('user_unconfirmed') && actor === 'system' && edit.overrideUnconfirm !== true) {
          return d;
        }
        return {
          ...d,
          status: 'confirmed' as const,
          needsReview: false,
          reasons: d.reasons.filter((reason) => reason !== 'user_unconfirmed'),
        };
      });
    case 'unconfirm':
      return base.map((d) =>
        edit.detectionIds.includes(d.id)
          ? {
              ...d,
              status: 'suggested' as const,
              needsReview: true,
              reasons: d.reasons.includes('user_unconfirmed')
                ? d.reasons
                : (['user_unconfirmed', ...d.reasons] as EffectiveDetection['reasons']),
            }
          : d,
      );
    case 'add':
      return [
        ...base,
        {
          id: edit.tempId,
          sheetKey: edit.sheetKey,
          x: edit.x,
          y: edit.y,
          w: 18,
          h: 18,
          typeKey: edit.typeKey,
          origin: 'user_added' as const,
          status: edit.typeKey ? ('confirmed' as const) : ('suggested' as const),
          confidence: 'high' as const,
          reasons: edit.typeKey ? [] : ['unclassified'],
          rawClass: 'manual',
          tagText: null,
          signature: null,
          source: 'manual' as const,
          areaId: null,
          needsReview: edit.typeKey == null,
        },
      ];
    case 'move':
      return base.map((d) => (d.id === edit.detectionId ? { ...d, x: edit.x, y: edit.y } : d));
    case 'set_note':
      return base.map((d) => (d.id === edit.detectionId ? { ...d, tagText: edit.tagText } : d));
    case 'set_label':
      return base.map((d) => (d.id === edit.detectionId ? { ...d, userLabel: edit.label } : d));
    case 'set_boq_excluded':
      return base.map((d) =>
        d.id === edit.detectionId
          ? {
              ...d,
              needsReview: edit.excluded ? false : d.typeKey == null,
              reasons: edit.excluded
                ? (['user_excluded', ...d.reasons.filter((reason) => reason !== 'user_excluded' && reason !== 'unclassified')] as EffectiveDetection['reasons'])
                : ((d.reasons.includes('unclassified') || d.typeKey
                    ? d.reasons.filter((reason) => reason !== 'user_excluded')
                    : ['unclassified', ...d.reasons.filter((reason) => reason !== 'user_excluded')]) as EffectiveDetection['reasons']),
            }
          : d,
      );
    case 'assign_legend':
      return base.map((d) =>
        d.id === edit.detectionId
          ? { ...d, legendRowIds: edit.legendRowId ? [edit.legendRowId] : [], legendKey: edit.legendRowId ?? undefined }
          : d,
      );
    case 'upsert_area':
    case 'delete_area':
    case 'set_floor':
    case 'set_sheet_multiplier':
    case 'set_scale':
    case 'set_sheet_included':
    case 'pair_sheets':
    case 'unpair_sheets':
    case 'confirm_plan_review':
    case 'assign_consultant':
    case 'set_unified_members':
    case 'set_linear_excluded':
    case 'set_linear_length':
    case 'confirm_linear':
    case 'calibrate_distance':
    case 'set_linear_type':
    case 'set_linear_diameter':
    case 'set_linear_material':
    case 'set_linear_points':
    case 'append_linear_point':
    case 'remove_linear_vertex':
    case 'split_linear':
    case 'join_linear':
    case 'reset_linear':
      return base;
  }
}

function withLinearQuantities(
  view: AnalysisView,
  deviceBoq: Boq,
  linear: readonly WorkerLinear[],
  edits: readonly TakeoffEdit[],
): Boq {
  const linearBoq = computeBoq({
    detections: [],
    sheets: view.sheets,
    areas: view.areas,
    catalog: view.catalog,
    ruleSet: view.ruleSet,
    linear: linearForBoq(linear, edits),
    state: deviceBoq.state,
  });
  const lengthLines = linearBoq.lines.filter((line) => line.lineKind === 'length');
  const warnings = new Set(deviceBoq.warnings.filter((warning) => warning !== BOQ_WARNING_SCALE_UNVERIFIED));
  for (const warning of linearBoq.warnings) {
    if (warning === BOQ_WARNING_DRAFT) continue;
    warnings.add(warning);
  }
  return withAreaQuantities(
    {
      ...deviceBoq,
      lines: [...deviceBoq.lines, ...lengthLines],
      warnings: [...warnings],
    },
    areasAfterEdits(view.areas, edits),
    sheetsWithVerifiedScale(view.sheets, edits),
    edits,
  );
}

export function applyEditsLocal(view: AnalysisView, edits: TakeoffEdit[]): AnalysisView {
  let detections = [...view.detections];
  let legend = [...(view.legend ?? [])];
  const linear = applyLinearEdits(view.linear ?? [], edits);
  for (const edit of edits) {
    detections = applyOne(detections, edit);
    if (edit.op === 'save_legend') {
      legend = legend.map((row) => (row.key === edit.legendKey ? { ...row, typeKey: edit.typeKey } : row));
    }
  }
  const visible = detections.filter((d) => !deletedIds.has(d.id));
  const deviceBoq = recomputeBoq(view, visible);
  return {
    ...view,
    detections: visible,
    legend,
    linear,
    boq: withLinearQuantities(view, deviceBoq, linear, edits),
    summary: { ...view.summary, revision: view.summary.revision + edits.length },
  };
}

export function resetEditScratch(): void {
  deletedIds.clear();
}