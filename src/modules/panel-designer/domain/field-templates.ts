import type { BoardLineup, PanelSection } from './types';

export const FIELD_TEMPLATE_KEY = 'projectflow.panel.field-templates';

export interface FieldTemplateSlot {
  readonly name: string;
  readonly role?: PanelSection['role'];
  readonly widthMm: number;
  readonly heightMm: number;
  readonly depthMm: number;
  readonly shell?: PanelSection['shell'];
  readonly reserveNote?: string | null;
}

/** Geometry only. A field template stores no feed links and no circuits. */
export interface FieldTemplate {
  readonly name: string;
  readonly arrangement: BoardLineup['arrangement'];
  readonly gapMm: number;
  readonly partitionMm: number;
  readonly slots: readonly FieldTemplateSlot[];
}

export function fieldTemplateFromSections(
  name: string,
  sections: readonly PanelSection[],
  lineup: BoardLineup | null | undefined,
): FieldTemplate | null {
  const slots = sections.filter((section) => (section.widthMm ?? 0) > 0 && (section.heightMm ?? 0) > 0).map((section) => ({
    name: section.name,
    role: section.role,
    widthMm: section.widthMm ?? 0,
    heightMm: section.heightMm ?? 0,
    depthMm: section.depthMm ?? 0,
    shell: section.shell,
    reserveNote: section.reserveNote,
  }));
  if (!name.trim() || slots.length === 0) return null;
  return {
    name: name.trim(),
    arrangement: lineup?.arrangement ?? 'row',
    gapMm: lineup?.gapMm ?? 0,
    partitionMm: lineup?.partitionMm ?? 0,
    slots,
  };
}

export function parseFieldTemplates(raw: string): FieldTemplate[] {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is FieldTemplate => {
      if (!item || typeof item !== 'object') return false;
      const row = item as FieldTemplate;
      return typeof row.name === 'string' && Array.isArray(row.slots);
    });
  } catch {
    return [];
  }
}
