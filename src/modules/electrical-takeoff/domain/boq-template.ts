import { z } from 'zod';

import type { BoqLine } from './contracts';

/** Closed formula list — anything else fails save/import validation. */
export const CLOSED_BOQ_FORMULA_KINDS = [
  'identity',
  'waste_percent',
  'round',
  'bundle_ceil',
  'sheet_multiplier',
  'floor_multiplier',
] as const;

export type ClosedBoqFormulaKind = (typeof CLOSED_BOQ_FORMULA_KINDS)[number];

export function isClosedBoqFormulaKind(value: string): value is ClosedBoqFormulaKind {
  return (CLOSED_BOQ_FORMULA_KINDS as readonly string[]).includes(value);
}

export const BOQ_QUANTITY_SOURCES = ['measured', 'calculated', 'estimated', 'manual'] as const;
export type BoqQuantitySource = (typeof BOQ_QUANTITY_SOURCES)[number];

const quantitySourceSchema = z.enum(BOQ_QUANTITY_SOURCES);

const formulaSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('identity') }),
  z.object({ kind: z.literal('waste_percent'), wastePercent: z.number().finite() }),
  z.object({ kind: z.literal('round'), decimals: z.number().int().min(0).max(6) }),
  z.object({
    kind: z.literal('bundle_ceil'),
    bundleSize: z.number().positive().finite(),
    componentItemIds: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    kind: z.literal('sheet_multiplier'),
    multipliers: z.record(z.string(), z.number().positive().finite()).refine((m) => Object.keys(m).length > 0),
  }),
  z.object({
    kind: z.literal('floor_multiplier'),
    multipliers: z.record(z.string(), z.number().positive().finite()).refine((m) => Object.keys(m).length > 0),
  }),
]);

export type BoqTemplateFormula = z.infer<typeof formulaSchema>;

const mappingOneToOneSchema = z.object({
  mode: z.literal('1:1'),
  typeKey: z.string().min(1),
});

const mappingOneToManySchema = z.object({
  mode: z.literal('1:N'),
  typeKey: z.string().min(1),
  componentTypeKeys: z.array(z.string().min(1)).min(1),
  bundleSize: z.number().positive().finite(),
  formula: z.literal('bundle_ceil'),
});

const mappingManyToOneSchema = z.object({
  mode: z.literal('N:1'),
  typeKeys: z.array(z.string().min(1)).min(2),
});

const mappingSchema = z.discriminatedUnion('mode', [mappingOneToOneSchema, mappingOneToManySchema, mappingManyToOneSchema]);

export type BoqTemplateMapping = z.infer<typeof mappingSchema>;

const itemSchema = z.object({
  id: z.string().min(1),
  itemNumber: z.string(),
  description: z.string().min(1),
  unit: z.string().min(1),
  sortOrder: z.number().int(),
  quantitySource: quantitySourceSchema,
  mapping: mappingSchema,
  formula: formulaSchema.optional(),
  manualQuantity: z.number().finite().optional(),
  libraryEntryId: z.string().optional(),
});

export type BoqTemplateItem = z.infer<typeof itemSchema>;

const chapterSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  sortOrder: z.number().int(),
  items: z.array(itemSchema),
});

export type BoqTemplateChapter = z.infer<typeof chapterSchema>;

const chaptersPayloadSchema = z.object({
  chapters: z.array(chapterSchema),
});

export type BoqTemplateDocument = {
  readonly chapters: readonly BoqTemplateChapter[];
};

export class BoqTemplateValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BoqTemplateValidationError';
  }
}

export function parseBoqTemplateChapters(chaptersJson: unknown): BoqTemplateDocument {
  const raw = chaptersJson;
  const payload =
    raw !== null && typeof raw === 'object' && !Array.isArray(raw) && 'chapters' in (raw as object)
      ? raw
      : { chapters: raw };
  const parsed = chaptersPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    throw new BoqTemplateValidationError(parsed.error.message);
  }
  for (const chapter of parsed.data.chapters) {
    for (const item of chapter.items) {
      if (item.quantitySource === 'manual' && item.manualQuantity === undefined) {
        throw new BoqTemplateValidationError(`manualQuantity required for item ${item.id}`);
      }
      if (item.formula && !isClosedBoqFormulaKind(item.formula.kind)) {
        throw new BoqTemplateValidationError(`unknown formula for item ${item.id}`);
      }
      if (item.mapping.mode === '1:N' && item.mapping.formula !== 'bundle_ceil') {
        throw new BoqTemplateValidationError(`1:N mapping requires bundle_ceil for item ${item.id}`);
      }
    }
  }
  return { chapters: parsed.data.chapters };
}

export function assertKnownFormulaToken(token: string): void {
  if (!isClosedBoqFormulaKind(token)) {
    throw new BoqTemplateValidationError(`unknown formula: ${token}`);
  }
}

export function roundQuantity(qty: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(qty * factor) / factor;
}

export function applyWastePercent(qty: number, wastePercent: number): number {
  return qty * (1 + wastePercent / 100);
}

export function bundleCeilQuantity(componentMax: number, bundleSize: number): number {
  return Math.ceil(componentMax / bundleSize);
}

export type ApplyFormulaContext = {
  readonly measuredQty: number;
  readonly componentQuantities?: ReadonlyMap<string, number>;
  readonly sheetKey?: string | null;
  readonly floor?: string | null;
};

export function applyBoqTemplateFormula(formula: BoqTemplateFormula, ctx: ApplyFormulaContext): number {
  const qty = ctx.measuredQty;
  switch (formula.kind) {
    case 'identity':
      return qty;
    case 'waste_percent':
      return applyWastePercent(qty, formula.wastePercent);
    case 'round':
      return roundQuantity(qty, formula.decimals);
    case 'bundle_ceil': {
      const sizes = formula.componentItemIds.map((id) => ctx.componentQuantities?.get(id) ?? 0);
      const maxComponent = sizes.length ? Math.max(...sizes) : qty;
      return bundleCeilQuantity(maxComponent, formula.bundleSize);
    }
    case 'sheet_multiplier': {
      const sheet = ctx.sheetKey?.trim();
      const mult = sheet ? formula.multipliers[sheet] : undefined;
      if (mult === undefined) return qty;
      return qty * mult;
    }
    case 'floor_multiplier': {
      const floor = ctx.floor?.trim();
      const mult = floor ? formula.multipliers[floor] : undefined;
      if (mult === undefined) return qty;
      return qty * mult;
    }
    default: {
      const _x: never = formula;
      return _x;
    }
  }
}

function linesForMapping(mapping: BoqTemplateMapping, lines: readonly BoqLine[]): BoqLine[] {
  const active = lines.filter((l) => !l.excluded);
  switch (mapping.mode) {
    case '1:1':
      return active.filter((l) => l.typeKey === mapping.typeKey);
    case '1:N':
      return active.filter((l) => l.typeKey === mapping.typeKey);
    case 'N:1':
      return active.filter((l) => l.typeKey !== null && mapping.typeKeys.includes(l.typeKey));
    default: {
      const _x: never = mapping;
      return _x;
    }
  }
}

function measuredQtyFromLines(lines: BoqLine[]): number {
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}

export type TemplateExportRow = {
  readonly chapterTitle: string;
  readonly chapterSort: number;
  readonly itemNumber: string;
  readonly description: string;
  readonly unit: string;
  readonly quantity: number | '—';
  readonly sortOrder: number;
  readonly lineKind?: BoqLine['lineKind'];
  readonly verified: boolean;
  readonly note?: string;
};

export function buildTemplateExportRows(
  template: BoqTemplateDocument,
  boqLines: readonly BoqLine[],
  options?: { undeterminedLabel?: string },
): TemplateExportRow[] {
  const rows: TemplateExportRow[] = [];
  const itemQtyById = new Map<string, number>();

  for (const chapter of [...template.chapters].sort((a, b) => a.sortOrder - b.sortOrder)) {
    for (const item of [...chapter.items].sort((a, b) => a.sortOrder - b.sortOrder)) {
      let measured = 0;
      if (item.quantitySource === 'manual') {
        measured = item.manualQuantity ?? 0;
      } else {
        const matched = linesForMapping(item.mapping, boqLines);
        measured = measuredQtyFromLines(matched);
      }
      itemQtyById.set(item.id, measured);

      let qty = measured;
      if (item.formula) {
        const componentQuantities = new Map<string, number>();
        if (item.formula.kind === 'bundle_ceil') {
          for (const cid of item.formula.componentItemIds) {
            componentQuantities.set(cid, itemQtyById.get(cid) ?? 0);
          }
        }
        qty = applyBoqTemplateFormula(item.formula, {
          measuredQty: measured,
          componentQuantities,
        });
      }

      const matched = linesForMapping(item.mapping, boqLines);
      const lengthLine = matched.find((l) => l.lineKind === 'length' || l.unit.includes('מ"א'));
      rows.push({
        chapterTitle: chapter.title,
        chapterSort: chapter.sortOrder,
        itemNumber: item.itemNumber,
        description: item.description,
        unit: item.unit,
        quantity: qty,
        sortOrder: item.sortOrder,
        lineKind: lengthLine?.lineKind,
        verified: matched.length > 0 ? matched.every((l) => l.verified) : item.quantitySource === 'manual',
        note: matched.length === 0 && item.quantitySource !== 'manual' ? options?.undeterminedLabel : undefined,
      });
    }
  }

  const mappedTypeKeys = new Set<string>();
  for (const chapter of template.chapters) {
    for (const item of chapter.items) {
      const m = item.mapping;
      if (m.mode === '1:1' || m.mode === '1:N') mappedTypeKeys.add(m.typeKey);
      if (m.mode === 'N:1') m.typeKeys.forEach((k) => mappedTypeKeys.add(k));
    }
  }

  const unmapped = boqLines
    .filter((l) => !l.excluded && (l.typeKey === null || !mappedTypeKeys.has(l.typeKey)))
    .sort((a, b) => a.label.localeCompare(b.label, 'he'));

  for (const line of unmapped) {
    rows.push({
      chapterTitle: '',
      chapterSort: 9_999,
      itemNumber: '',
      description: line.label,
      unit: line.unit,
      quantity: line.quantity,
      sortOrder: 9_999,
      lineKind: line.lineKind,
      verified: line.verified,
    });
  }

  return rows;
}

export function sortBoqLinesByTemplate(template: BoqTemplateDocument, lines: readonly BoqLine[]): BoqLine[] {
  const orderIndex = new Map<string, number>();
  let idx = 0;
  const sortedChapters = [...template.chapters].sort((a, b) => a.sortOrder - b.sortOrder);
  for (const chapter of sortedChapters) {
    const sortedItems = [...chapter.items].sort((a, b) => a.sortOrder - b.sortOrder);
    for (const item of sortedItems) {
      const keys = linesForMapping(item.mapping, lines).map((l) => l.key);
      for (const key of keys) {
        if (!orderIndex.has(key)) orderIndex.set(key, idx++);
      }
    }
  }
  return [...lines].sort((a, b) => {
    const ai = orderIndex.get(a.key) ?? 1_000_000;
    const bi = orderIndex.get(b.key) ?? 1_000_000;
    if (ai !== bi) return ai - bi;
    return a.label.localeCompare(b.label, 'he');
  });
}

export function resolvePreferredBoqTemplate<T extends { officeId: string | null }>(
  templates: readonly T[],
  officeId: string | null | undefined,
): T | null {
  if (!templates.length) return null;
  if (officeId) {
    const officeMatch = templates.find((t) => t.officeId === officeId);
    if (officeMatch) return officeMatch;
  }
  return templates.find((t) => t.officeId === null) ?? templates[0] ?? null;
}