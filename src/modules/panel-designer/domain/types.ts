/** Panel document. Views are projections of this model. */

export const PANEL_SCHEMA_VERSION = 1 as const;

export type SourceKind = 'grid' | 'generator' | 'solar' | 'other';
export type BoardKind =
  | 'apartment'
  | 'floor'
  | 'main'
  | 'public'
  | 'parking'
  | 'pumps'
  | 'lighting'
  | 'commercial'
  | 'industrial'
  | 'office'
  | 'hvac'
  | 'custom';
export type CircuitKind = 'power' | 'control' | 'motor';
export type LinkRole = 'power' | 'control';
export type WidthSource = 'estimated' | 'verified';
export type SymbolStatus = 'extracted' | 'approved' | 'not_a_symbol';

export type CircuitPhase = 'L1' | 'L2' | 'L3' | 'L1L2L3';

export interface PanelSource {
  readonly id: string;
  readonly kind: SourceKind;
  readonly name: string;
  /** Incoming cable the user typed. Empty means the sheet draws no cable. */
  readonly cable?: string | null;
  /** Supply voltage the user typed. It is not a calculated value. */
  readonly voltage?: string | null;
}

export interface PanelSection {
  readonly id: string;
  readonly name: string;
  readonly order: number;
}

export interface RailReserve {
  readonly start: number;
  readonly width: number;
  readonly note?: string | null;
  /** Percent of the rail, when the user chose a percent. Used again after the rail grows. */
  readonly percent?: number | null;
}

export interface PanelRail {
  readonly id: string;
  readonly sectionId: string;
  readonly order: number;
  readonly modules: number;
  /** Empty module spans. They are not devices and they stay out of the quantities. */
  readonly reservedRanges?: readonly RailReserve[];
}

export interface PanelBusbar {
  readonly id: string;
  readonly name: string;
  /** Millimetres on the mounting plate. Absent means the bar is a name only. */
  readonly xMm?: number;
  readonly yMm?: number;
  readonly wMm?: number;
  readonly hMm?: number;
  readonly depthMm?: number;
  readonly estimated?: true;
  /** Power, neutral and earth stay separate. A missing role is read from the name. */
  readonly role?: 'power' | 'neutral' | 'earth' | null;
  /** The supply the user assigned. Neutral and earth are not given a power feed. */
  readonly fedFromId?: string | null;
  readonly fedFromKind?: 'source' | 'device' | null;
  /** Optional physical field. A bus is not a field. */
  readonly sectionId?: string | null;
}

/** A protection group the user defined. Membership is by name or id, not an automatic match. */
export interface RcdGroup {
  readonly id: string;
  readonly name: string;
  readonly sectionId: string | null;
  readonly busbarId: string | null;
  readonly deviceId: string | null;
  readonly poles: number;
  readonly amps: number | null;
  readonly residualMa: number | null;
  readonly kind: 'rcd' | 'rcbo';
}

export type QuarterTurn = 0 | 90 | 180 | 270;
export type PlacementHost = 'din' | 'plate';

/** Free size on the mounting plate. A DIN device can keep its rail and also carry this box. */
export interface DeviceLayout {
  readonly host: PlacementHost;
  readonly xMm: number;
  readonly yMm: number;
  readonly wMm: number;
  readonly hMm: number;
  readonly dMm: number;
  readonly rotation: QuarterTurn;
  readonly estimated: true;
}

export interface WiringDuct {
  readonly id: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly wMm: number;
  readonly hMm: number;
  readonly estimated: true;
}

export interface IndustrialLayout {
  /** Null means the pointer is not snapped. */
  readonly snapMm: number | null;
  readonly ducts: readonly WiringDuct[];
}

export type SchematicKind = 'coil' | 'contact' | 'aux' | 'button' | 'lamp' | 'terminal' | 'generic';

export interface SchematicSymbol {
  readonly id: string;
  readonly sheetId: string;
  readonly kind: SchematicKind;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly deviceId: string | null;
  readonly terminal: string;
  readonly draft: true;
}

export interface SchematicWire {
  readonly id: string;
  readonly sheetId: string;
  readonly fromSymbolId: string;
  readonly toSymbolId: string;
  readonly points: readonly { readonly x: number; readonly y: number }[];
  readonly note: string;
  readonly draft: true;
}

export interface SchematicModel {
  readonly symbols: readonly SchematicSymbol[];
  readonly wires: readonly SchematicWire[];
}

export interface DeviceRating {
  readonly amps: number | null;
  readonly curve: string | null;
  readonly residualMa: number | null;
  readonly kiloAmps: number | null;
  readonly description: string;
}

export interface PanelDevice {
  readonly id: string;
  readonly libraryItemId: string;
  readonly tag: string;
  readonly sectionId: string;
  readonly railId: string;
  readonly moduleIndex: number;
  readonly widthModules: number;
  readonly widthSource: WidthSource;
  readonly poles: number;
  readonly rating: DeviceRating;
  readonly circuitId: string | null;
  /** Missing on a modular device. Plate host does not occupy a DIN slot. */
  readonly layout?: DeviceLayout;
  /** Role label from the circuit recipe. Several devices may share one role. */
  readonly scheduleRole?: string | null;
  /** Used by more than one circuit. Deleting one circuit must not remove it. */
  readonly shared?: boolean | null;
}

export type CircuitOrigin = 'manual' | 'template' | 'excel' | 'paste' | 'dwg' | 'pdf';
export type ScheduleListKind = 'circuit' | 'control';

export interface CircuitBinding {
  readonly bindingId: string;
  readonly role: string;
  readonly deviceId: string;
}

export interface CircuitRawValue {
  readonly field: string;
  readonly raw: string;
  readonly parsed: string;
  readonly source: string;
}

export interface PanelCircuit {
  readonly id: string;
  readonly name: string;
  readonly kind: CircuitKind;
  readonly description: string;
  /** Shown on the single-line only when the user typed it. Never invented. */
  readonly cable?: string | null;
  /** Shown only when the user chose a phase and the phase layer is on. */
  readonly phase?: CircuitPhase | null;
  /** User-chosen control supply voltage. Not a verified coil rating. */
  readonly controlVoltage?: string | null;
  /** User-chosen coil voltage. Empty means it was not stated. */
  readonly coilVoltage?: string | null;
  /** User-chosen control supply. Empty means AC or DC was not stated. */
  readonly controlSupplyKind?: 'ac' | 'dc' | null;
  /** Display number. Independent of the internal id. Sorting never rewrites it. */
  readonly circuitNumber?: string | null;
  readonly templateId?: string | null;
  readonly values?: Readonly<Record<string, string>> | null;
  readonly sectionId?: string | null;
  readonly sourceId?: string | null;
  readonly rcdGroupKey?: string | null;
  /** Distribution bus name from the list, resolved when a bar with that name exists. */
  readonly busbarName?: string | null;
  readonly busbarId?: string | null;
  /** Shared control breaker chosen by group name. The first built circuit owns the device. */
  readonly controlGroupKey?: string | null;
  /** Child board this outgoing circuit feeds, when the user named one. */
  readonly feedsBoardName?: string | null;
  /** Supply gear, metering, or an ordinary outgoing circuit. */
  readonly planningRole?: 'outgoing' | 'supply' | 'auxiliary' | null;
  readonly poles?: number | null;
  readonly amps?: number | null;
  readonly curve?: string | null;
  readonly kiloAmps?: number | null;
  readonly loadAmps?: number | null;
  readonly powerKw?: number | null;
  readonly outletCount?: number | null;
  readonly copies?: number | null;
  readonly reserve?: boolean | null;
  readonly parentCircuitId?: string | null;
  readonly origin?: CircuitOrigin | null;
  readonly missingKeys?: readonly string[] | null;
  readonly raw?: readonly CircuitRawValue[] | null;
  readonly manualOverride?: boolean | null;
  readonly bindings?: readonly CircuitBinding[] | null;
  readonly sharedControlDeviceId?: string | null;
  readonly listKind?: ScheduleListKind | null;
  readonly linkedCircuitNumber?: string | null;
}

export interface FeedLink {
  readonly id: string;
  readonly fromId: string;
  readonly fromKind: 'source' | 'device' | 'busbar';
  readonly toDeviceId: string;
  readonly role: LinkRole;
  /** A template proposal. It is not a verified terminal connection. */
  readonly draft?: boolean;
  /** What the draft line claims. Empty means no terminal role was stated. */
  readonly note?: string;
  /** Functional contact state. Absent means the template did not state one. */
  readonly contact?: 'no' | 'nc' | null;
  /** How this wire joins the previous one. Absent means a plain series proposal. */
  readonly join?: 'series' | 'parallel' | null;
  /** Feed, contact, coil, holding contact, lamp, device supply, circuit load, logical reference, or a power reference. */
  readonly wireRole?: 'feed' | 'contact' | 'coil' | 'hold' | 'lamp' | 'power' | 'supply' | 'load' | 'logic' | null;
  /** Selector position this wire belongs to, such as ידני or אוטומטי. */
  readonly state?: string | null;
  /** Role of the device whose own contact this wire draws. Not a second device. */
  readonly ofCoil?: string | null;
}

/** How many control circuits share one schematic sheet. */
export const CONTROL_CIRCUITS_PER_SHEET = 2;

export interface ControlSheetRef {
  readonly id: string;
  readonly templateId: string;
  readonly title: string;
  readonly circuitId: string;
  readonly draft: true;
  readonly sourceNote: string;
  /** False when the template is an equipment list and its wiring was not defined. */
  readonly connectionsDefined?: boolean;
}

export interface PanelBoard {
  readonly id: string;
  readonly name: string;
  readonly kind: BoardKind;
  readonly sections: readonly PanelSection[];
  readonly rails: readonly PanelRail[];
  readonly busbars: readonly PanelBusbar[];
  readonly rcdGroups?: readonly RcdGroup[];
  readonly devices: readonly PanelDevice[];
  readonly circuits: readonly PanelCircuit[];
  readonly links: readonly FeedLink[];
  readonly location?: string | null;
  readonly drawingNumber?: string | null;
  readonly revision?: string | null;
  /** Explicit supply from another board in this document. Position never sets this. */
  readonly fedFromBoardId?: string | null;
  /** Outgoing circuit on the feeding board, when the user named one. The board link alone is not enough. */
  readonly fedFromCircuitId?: string | null;
  readonly sheets?: readonly ControlSheetRef[];
  /** Outer cabinet size. Estimated presets are not a manufacturer model. */
  readonly envelope?: BoardEnvelope | null;
  /**
   * Physical DIN order for new placements and an explicit rearrange.
   * Missing means right to left. Changing it does not move devices already placed.
   */
  readonly mountDirection?: 'rtl' | 'ltr';
  /** Free plate geometry. Older documents simply have no field. */
  readonly industrial?: IndustrialLayout;
  /** Hand-drawn control sheet. It is not a verified diagram. */
  readonly schematic?: SchematicModel;
}

export interface DoorDevice {
  readonly id: string;
  readonly label: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly wMm: number;
  readonly hMm: number;
  readonly rotation?: QuarterTurn;
  readonly estimated: true;
}

export interface BoardEnvelope {
  readonly presetId: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly depthMm: number;
  readonly estimated: true;
  readonly plateInsetMm?: number;
  readonly ductMm?: number;
  readonly doorDevices?: readonly DoorDevice[];
}

export interface PanelDocument {
  readonly schemaVersion: typeof PANEL_SCHEMA_VERSION;
  readonly id: string;
  readonly name: string;
  readonly sources: readonly PanelSource[];
  readonly boards: readonly PanelBoard[];
  /** Owner decisions. A shared geometry hash never writes this map. */
  readonly approvals: Readonly<Record<string, 'approved' | 'not_a_symbol'>>;
  readonly projectId?: string | null;
  readonly projectName?: string | null;
  readonly drawingNumber?: string | null;
  readonly drawingNumberFront?: string | null;
  readonly drawingNumberSld?: string | null;
  readonly revision?: string | null;
  readonly sheetSize?: 'A4' | 'A3' | 'A2' | null;
  readonly sheetOrientation?: 'landscape' | 'portrait' | null;
  readonly showCircuitLabels?: boolean | null;
  /** Phase marks are drawn only for circuits whose phase was chosen. */
  readonly showPhases?: boolean | null;
  /** Breaking capacity is drawn only where the user entered kiloamps. */
  readonly showBreaking?: boolean | null;
  /** Outgoing circuit index. Missing means the numbers are shown. */
  readonly showCircuitIndex?: boolean | null;
  /** Missing on older documents. Those keep editing the first board. */
  readonly activeBoardId?: string | null;
  readonly importMapName?: string | null;
}

export interface StructuralIssue {
  readonly code: 'overlap' | 'self-feed' | 'cycle' | 'dangling-link' | 'off-rail';
  readonly message: string;
}

export interface BoqLine {
  readonly key: string;
  readonly libraryItemId: string;
  readonly label: string;
  readonly quantity: number;
  readonly amps: number | null;
  readonly poles: number;
  readonly curve: string | null;
  readonly residualMa: number | null;
  readonly kiloAmps: number | null;
  readonly tags: readonly string[];
  readonly widthSource: WidthSource;
  readonly verified: false;
}

export interface SingleLineNode {
  readonly id: string;
  readonly tag: string;
  readonly label: string;
  readonly depth: number;
  readonly kind: 'source' | 'device';
}

export interface SingleLineEdge {
  readonly fromId: string;
  readonly toId: string;
  readonly role: LinkRole;
}

export interface SingleLineGraph {
  readonly nodes: readonly SingleLineNode[];
  readonly edges: readonly SingleLineEdge[];
}
