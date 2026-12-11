import { activeBoard, newId, placeDevice, setSupplySource, toggleBusbar, type CommandResult } from './document';
import { addEmptyBoard, selectBoard, setBoardFeed } from './multi-board';
import { addScheduleRow } from './schedule';
import type { PanelDocument } from './types';

export type WizardDeviceFamily = 'mcb' | 'mccb' | 'isolator' | 'rcd' | 'rcbo' | 'main';

export interface WizardGear {
  readonly description: string;
  readonly family: WizardDeviceFamily;
  readonly poles: number;
  readonly amps: number | null;
}

export interface WizardStructure {
  readonly sources: readonly string[];
  readonly busbars: readonly string[];
  readonly mainBreaker: WizardGear | null;
  readonly protections: readonly WizardGear[];
  readonly controlFeed: (WizardGear & { readonly voltage: string }) | null;
  readonly supplyVoltage?: string;
  readonly essentialBoard?: boolean;
  readonly subfeed?: WizardGear | null;
}

function widthFor(family: WizardDeviceFamily, poles: number): number {
  const polesWidth = Math.max(1, poles);
  return family === 'mccb' ? Math.max(3, polesWidth) : polesWidth;
}

function placeChosen(
  document: PanelDocument,
  gear: WizardGear,
  listKind: 'circuit' | 'control',
  voltage?: string,
  templateId?: string,
): CommandResult {
  const description = gear.description.trim() || (listKind === 'control' ? 'הזנת פיקוד' : 'מפסק');
  const added = addScheduleRow(document, {
    description,
    name: description,
    poles: gear.poles,
    amps: gear.amps,
    templateId: templateId ?? null,
    listKind,
    controlVoltage: voltage?.trim() || null,
    origin: 'manual',
    missingKeys: gear.amps == null ? ['amps'] : [],
  });
  if (!added.ok) return added;
  const circuit = activeBoard(added.document).circuits.at(-1);
  return placeDevice(added.document, {
    libraryItemId: `wizard-${gear.family}`,
    poles: gear.poles,
    widthModules: widthFor(gear.family, gear.poles),
    amps: gear.amps,
    description,
    circuitId: circuit?.id ?? null,
  });
}

/**
 * Places only what the user marked. Ratings stay as typed.
 * Nothing here is an engineering match.
 */
export function applyWizardStructure(document: PanelDocument, spec: WizardStructure): CommandResult {
  let current = document;
  const sources = spec.sources.map((item) => item.trim()).filter(Boolean);
  if (sources.length > 0) {
    const [first, ...rest] = sources;
    const set = setSupplySource(current, first!);
    if (!set.ok) return set;
    const extra = rest.map((name) => ({ id: newId('src'), kind: 'grid' as const, name }));
    current = { ...set.document, sources: [...set.document.sources, ...extra] };
  }
  const typedVoltage = spec.supplyVoltage?.trim();
  if (typedVoltage && current.sources[0]) {
    const [first, ...rest] = current.sources;
    current = { ...current, sources: [{ ...first!, voltage: typedVoltage }, ...rest] };
  }
  for (const name of spec.busbars) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    if (activeBoard(current).busbars.some((bar) => bar.name === trimmed)) continue;
    const toggled = toggleBusbar(current, trimmed);
    if (!toggled.ok) return toggled;
    current = toggled.document;
  }
  if (spec.mainBreaker) {
    const placed = placeChosen(current, spec.mainBreaker, 'circuit');
    current = placed.document;
  }
  for (const gear of spec.protections) {
    current = placeChosen(current, gear, 'circuit').document;
  }
  if (spec.controlFeed?.description.trim()) {
    current = placeChosen(current, spec.controlFeed, 'control', spec.controlFeed.voltage).document;
  }
  if (spec.subfeed) {
    current = placeChosen(current, spec.subfeed, 'circuit', undefined, 'subfeed').document;
  }
  if (spec.essentialBoard) {
    const mainId = activeBoard(current).id;
    const added = addEmptyBoard(current, 'לוח חיוני');
    if (added.ok) {
      const essentialId = added.document.activeBoardId;
      const fed = essentialId ? setBoardFeed(added.document, essentialId, mainId) : added;
      const back = selectBoard(fed.ok ? fed.document : added.document, mainId);
      if (back.ok) current = back.document;
    }
  }
  return { ok: true, document: current };
}
