import { activeBoard, newId, placeDevice, setSupplySource, toggleBusbar, type CommandResult } from './document';
import { connectDefinedSupply } from './feed-structure';
import { addEmptyBoard, selectBoard, setBoardFeed } from './multi-board';
import { addScheduleRow, ensureNamedSection } from './schedule';
import type { PanelDocument, SourceKind } from './types';

export function sourceKindFromName(name: string): SourceKind {
  const text = name.trim().toLowerCase();
  if (text.includes('גנרטור') || text.includes('generator')) return 'generator';
  if (text.includes('סולאר') || text.includes('שמש') || text.includes('solar')) return 'solar';
  if (text.includes('אל-פסק') || text.includes('אל פסק') || text.includes('ups')) return 'ups';
  if (text.includes('שנאי') || text.includes('transformer')) return 'transformer';
  if (text.includes('אגירה') || text.includes('storage')) return 'storage';
  return 'grid';
}

export type WizardDeviceFamily = 'mcb' | 'mccb' | 'isolator' | 'rcd' | 'rcbo' | 'main';

export interface WizardGear {
  readonly description: string;
  readonly family: WizardDeviceFamily;
  readonly poles: number;
  readonly amps: number | null;
  readonly residualMa?: number | null;
  readonly sectionName?: string | null;
  readonly busName?: string | null;
}

export interface WizardStructure {
  readonly sources: readonly string[];
  readonly busbars: readonly string[];
  readonly mainBreaker: WizardGear | null;
  readonly protections: readonly WizardGear[];
  readonly controlFeed: (WizardGear & { readonly voltage: string }) | null;
  readonly controlFeeds?: readonly (WizardGear & { readonly voltage: string })[];
  readonly metering?: readonly ('multimeter' | 'ct' | 'phase-lamps')[];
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
  let current = document;
  if (gear.sectionName?.trim()) {
    const named = ensureNamedSection(current, gear.sectionName);
    if (named.ok) current = named.document;
  }
  const section = gear.sectionName?.trim()
    ? activeBoard(current).sections.find((item) => item.name === gear.sectionName?.trim())
    : null;
  const added = addScheduleRow(current, {
    description,
    name: description,
    poles: gear.poles,
    amps: gear.amps,
    templateId: templateId ?? null,
    listKind,
    controlVoltage: voltage?.trim() || null,
    sectionId: section?.id ?? null,
    rcdGroupKey: gear.family === 'rcd' || gear.family === 'rcbo' ? description : null,
    busbarName: gear.busName?.trim() || null,
    planningRole: 'supply',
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
    residualMa: gear.residualMa ?? null,
    description,
    circuitId: circuit?.id ?? null,
    sectionId: section?.id ?? null,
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
    const extra = rest.map((name) => ({ id: newId('src'), kind: sourceKindFromName(name), name, role: sourceKindFromName(name) === 'ups' ? 'downstream' as const : 'independent' as const }));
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
  const controlFeeds = spec.controlFeeds?.length
    ? spec.controlFeeds
    : spec.controlFeed?.description.trim()
      ? [spec.controlFeed]
      : [];
  for (const feed of controlFeeds) {
    if (!feed.description.trim()) continue;
    const placed = placeChosen(current, feed, 'control', feed.voltage);
    if (placed.ok) current = placed.document;
  }
  for (const meter of spec.metering ?? []) {
    const description = meter === 'multimeter' ? 'רב־מודד' : meter === 'ct' ? 'שנאי זרם' : 'חיווי';
    const added = addScheduleRow(current, {
      description,
      name: description,
      templateId: meter,
      listKind: 'circuit',
      planningRole: 'auxiliary',
      origin: 'manual',
    });
    if (added.ok) current = added.document;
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
  return { ok: true, document: connectDefinedSupply(current) };
}
