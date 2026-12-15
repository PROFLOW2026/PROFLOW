import type { BoqLine, CatalogType } from './contracts';

export type ExternalColumn =
  | 'item'
  | 'description'
  | 'unit'
  | 'quantity'
  | 'chapter'
  | 'subchapter'
  | 'building'
  | 'floor'
  | 'notes';

export type ExternalMapping = Partial<Record<ExternalColumn, number>>;

export type ExternalRow = {
  readonly id: string;
  readonly sheet: string;
  readonly item: string;
  readonly description: string;
  readonly unit: string;
  readonly quantity: number | null;
  readonly chapter: string;
  readonly subchapter: string;
  readonly building: string;
  readonly floor: string;
  readonly notes: string;
};

export type MatchKind = 'certain' | 'suggested' | 'none';

export type ComparisonStatus =
  | 'match'
  | 'higher'
  | 'lower'
  | 'missing_external'
  | 'missing_internal'
  | 'unit_mismatch'
  | 'needs_review'
  | 'insufficient';

export type ComparisonRow = {
  readonly id: string;
  readonly externalItem: string;
  readonly externalDescription: string;
  readonly internalLabel: string;
  readonly unit: string;
  readonly externalQuantity: number | null;
  readonly internalQuantity: number | null;
  readonly gap: number | null;
  readonly gapPercent: number | null;
  readonly source: string;
  readonly status: ComparisonStatus;
  readonly matchKind: MatchKind;
  readonly typeKey: string | null;
};

export type ComparisonReport = {
  readonly draft: boolean;
  readonly partial: boolean;
  readonly ready: boolean;
  readonly rows: ComparisonRow[];
  readonly summary: {
    readonly checked: number;
    readonly matched: number;
    readonly gaps: number;
    readonly missing: number;
    readonly review: number;
    readonly complete: boolean;
  };
};

export type CompareScope = { readonly kind: 'all' | 'building' | 'floor'; readonly value?: string };

const HEADER_WORDS: Record<ExternalColumn, readonly string[]> = {
  item: ['מספר סעיף', 'מס סעיף', 'item', 'number', 'code', 'סעיף', 'מספר'],
  description: ['תיאור הסעיף', 'description', 'תיאור', 'תאור', 'פריט'],
  unit: ['יחידת מידה', 'unit', 'יחידה', 'יח'],
  quantity: ['quantity', 'qty', 'כמות'],
  chapter: ['chapter', 'פרק'],
  subchapter: ['subchapter', 'תת פרק', 'תת-פרק'],
  building: ['building', 'מבנה'],
  floor: ['floor', 'level', 'קומה'],
  notes: ['remark', 'notes', 'הערות', 'הערה'],
};

const EXTRA_PHRASES: Record<string, readonly string[]> = {
  'power.socket.single': ['שקע חד פאזי', 'שקע חד-פאזי', 'נקודת שקע'],
};

const SUMMARY = /^(סה.?כ|סיכום(?: ביניים)?|total|subtotal|grand total)(?:\s|$)/i;

function norm(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(/["'׳״`]/g, '')
    .replace(/[-–—_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function headerKey(cell: string): ExternalColumn | null {
  const text = norm(cell);
  if (!text) return null;
  let best: { key: ExternalColumn; length: number } | null = null;
  for (const [key, words] of Object.entries(HEADER_WORDS) as [ExternalColumn, readonly string[]][]) {
    for (const word of words) {
      const token = norm(word);
      if (text === token || text.includes(token)) {
        if (!best || token.length > best.length) best = { key, length: token.length };
      }
    }
  }
  return best?.key ?? null;
}

export function detectExternalColumns(header: readonly string[]): { mapping: ExternalMapping; ambiguous: boolean } {
  const mapping: ExternalMapping = {};
  const used = new Set<ExternalColumn>();
  header.forEach((cell, index) => {
    const key = headerKey(cell);
    if (!key || used.has(key)) return;
    used.add(key);
    mapping[key] = index;
  });
  const ambiguous = mapping.description == null || mapping.quantity == null;
  return { mapping, ambiguous };
}

function cellText(value: string | number | null | undefined): string {
  if (value == null) return '';
  return String(value).trim();
}

function cellQuantity(value: string | number | null | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100) / 100;
  const text = cellText(value).replace(/,/g, '').replace(/[^\d.-]/g, '');
  if (!text || text === '-' || text === '.') return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

function isSummary(description: string, item: string): boolean {
  return SUMMARY.test(norm(description)) || SUMMARY.test(norm(item));
}

export function rowsFromSheet(
  sheet: string,
  matrix: readonly (readonly (string | number | null)[])[],
  mappingOverride?: ExternalMapping,
): { rows: ExternalRow[]; mapping: ExternalMapping; ambiguous: boolean; headerRow: number } {
  let headerRow = -1;
  let detected = { mapping: {} as ExternalMapping, ambiguous: true };
  for (let i = 0; i < Math.min(matrix.length, 25); i += 1) {
    const candidate = detectExternalColumns((matrix[i] ?? []).map((cell) => cellText(cell)));
    if (!candidate.ambiguous) {
      headerRow = i;
      detected = candidate;
      break;
    }
  }
  const mapping = mappingOverride ?? detected.mapping;
  const ambiguous = mapping.description == null || mapping.quantity == null;
  const rows: ExternalRow[] = [];
  if (ambiguous) return { rows, mapping, ambiguous, headerRow };
  for (let i = (headerRow < 0 ? 0 : headerRow + 1); i < matrix.length; i += 1) {
    const line = matrix[i] ?? [];
    const description = cellText(line[mapping.description ?? -1]);
    const item = cellText(line[mapping.item ?? -1]);
    const quantity = cellQuantity(line[mapping.quantity ?? -1]);
    if (!description && quantity == null) continue;
    if (isSummary(description, item)) continue;
    rows.push({
      id: `${sheet}:${i + 1}`,
      sheet,
      item,
      description,
      unit: cellText(line[mapping.unit ?? -1]),
      quantity,
      chapter: cellText(line[mapping.chapter ?? -1]) || sheet,
      subchapter: cellText(line[mapping.subchapter ?? -1]),
      building: cellText(line[mapping.building ?? -1]),
      floor: cellText(line[mapping.floor ?? -1]),
      notes: cellText(line[mapping.notes ?? -1]),
    });
  }
  return { rows, mapping, ambiguous, headerRow };
}

function canonUnit(unit: string): string {
  const text = norm(unit).replace(/\s/g, '');
  if (!text) return '';
  if (['יח', 'יחידה', 'unit', 'pcs', 'nr', 'each', 'no'].includes(text)) return 'count';
  if (['מ', 'מא', 'm', 'meter', 'מטר'].includes(text)) return 'm';
  if (['מר', 'm2', 'sqm', 'מטרמרובע'].includes(text)) return 'm2';
  if (['קומפלט', 'קומפ', 'set'].includes(text)) return 'set';
  return text;
}

function unitsConflict(externalUnit: string, internalUnit: string): boolean {
  const left = canonUnit(externalUnit);
  const right = canonUnit(internalUnit);
  if (!left || !right) return false;
  return left !== right;
}

type Hit = { typeKey: string; label: string; unit: string; length: number };

function catalogHits(description: string, catalog: readonly CatalogType[]): Hit[] {
  const text = norm(description);
  if (!text) return [];
  const hits: Hit[] = [];
  for (const type of catalog) {
    if (type.archived) continue;
    const phrases = [type.nameHe, ...type.keywordsHe, ...(EXTRA_PHRASES[type.key] ?? [])];
    let longest = 0;
    for (const phrase of phrases) {
      const token = norm(phrase);
      if (token.length < 3) continue;
      if (text.includes(token)) longest = Math.max(longest, token.length);
    }
    if (longest > 0) hits.push({ typeKey: type.key, label: type.nameHe, unit: type.unit, length: longest });
  }
  const best = Math.max(0, ...hits.map((hit) => hit.length));
  return hits.filter((hit) => hit.length === best);
}

export function matchExternalRow(
  row: ExternalRow,
  catalog: readonly CatalogType[],
  acceptedTypeKey?: string | null,
): { kind: MatchKind; typeKey: string | null; label: string; unit: string } {
  if (acceptedTypeKey) {
    const chosen = catalog.find((type) => type.key === acceptedTypeKey);
    if (chosen) return { kind: 'certain', typeKey: chosen.key, label: chosen.nameHe, unit: chosen.unit };
  }
  const hits = catalogHits(row.description, catalog);
  if (hits.length === 0) return { kind: 'none', typeKey: null, label: '', unit: '' };
  const winner = hits[0];
  if (!winner) return { kind: 'none', typeKey: null, label: '', unit: '' };
  if (hits.length > 1) return { kind: 'suggested', typeKey: null, label: hits.map((hit) => hit.label).join(' / '), unit: winner.unit };
  if (unitsConflict(row.unit, winner.unit)) return { kind: 'none', typeKey: winner.typeKey, label: winner.label, unit: winner.unit };
  return { kind: 'certain', typeKey: winner.typeKey, label: winner.label, unit: winner.unit };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function inScope(line: BoqLine, scope: CompareScope): boolean {
  if (scope.kind === 'all' || !scope.value) return true;
  if (scope.kind === 'floor') {
    const floors = [line.floor, ...(line.sources ?? []).map((source) => source.floor)].filter(Boolean);
    return floors.includes(scope.value);
  }
  return (line.sources ?? []).some((source) => source.building === scope.value);
}

function sourceText(lines: readonly BoqLine[]): string {
  const parts = new Set<string>();
  for (const line of lines) {
    for (const source of line.sources ?? []) {
      const factor = source.repeat === 1 ? '' : ` x ${source.repeat}`;
      parts.add(`${source.fileName}${source.floor ? ` ${source.floor}` : ''}${factor}`);
    }
  }
  return [...parts].join(', ');
}

export function compareExternalBoq(input: {
  readonly rows: readonly ExternalRow[];
  readonly lines: readonly BoqLine[];
  readonly catalog: readonly CatalogType[];
  readonly scope?: CompareScope;
  readonly draft: boolean;
  readonly ready: boolean;
  readonly accepted?: Readonly<Record<string, string>>;
}): ComparisonReport {
  const scope = input.scope ?? { kind: 'all' };
  const internal = input.lines.filter((line) => !line.excluded && line.quantity > 0 && inScope(line, scope));
  const byType = new Map<string, { label: string; unit: string; quantity: number; lines: BoqLine[] }>();
  for (const line of internal) {
    if (!line.typeKey) continue;
    const key = `${line.discipline || 'electrical'}|${line.typeKey}|${canonUnit(line.unit) || norm(line.unit)}`;
    const current = byType.get(key) ?? { label: line.label, unit: line.unit, quantity: 0, lines: [] };
    current.quantity = round2(current.quantity + line.quantity);
    current.lines.push(line);
    byType.set(key, current);
  }

  const used = new Set<string>();
  const rows: ComparisonRow[] = [];
  const certain = new Map<string, { rows: ExternalRow[]; match: ReturnType<typeof matchExternalRow> }>();
  for (const row of input.rows) {
    const match = matchExternalRow(row, input.catalog, input.accepted?.[row.id] ?? null);
    if (match.kind === 'suggested' || (match.kind === 'none' && !match.typeKey)) {
      const comparable = input.ready && internal.length > 0;
      rows.push(blankRow(row, match.kind === 'suggested' || !comparable ? (match.kind === 'suggested' ? 'needs_review' : 'insufficient') : 'missing_internal', match));
      continue;
    }
    if (match.typeKey && unitsConflict(row.unit, match.unit)) {
      rows.push(blankRow(row, 'unit_mismatch', match));
      continue;
    }
    if (!match.typeKey || row.quantity == null) {
      rows.push(blankRow(row, 'insufficient', match));
      continue;
    }
    const key = `electrical|${match.typeKey}|${canonUnit(match.unit) || norm(match.unit)}`;
    const bucket = certain.get(key) ?? { rows: [], match };
    bucket.rows.push(row);
    certain.set(key, bucket);
  }
  for (const [key, bucket] of certain) {
    const found = byType.get(key);
    used.add(key);
    const external = round2(bucket.rows.reduce((sum, row) => sum + (row.quantity ?? 0), 0));
    const sample = bucket.rows[0];
    if (!sample) continue;
    const combined: ExternalRow = {
      ...sample,
      id: bucket.rows.map((row) => row.id).join(','),
      item: bucket.rows.map((row) => row.item).filter(Boolean).join(', '),
      description: bucket.rows.map((row) => row.description).join(' + '),
      quantity: external,
    };
    if (!input.ready || internal.length === 0) {
      rows.push(quantityRow(combined, bucket.match, null, found?.lines ?? [], 'insufficient'));
      continue;
    }
    if (!found) {
      rows.push(quantityRow(combined, bucket.match, null, [], 'missing_internal'));
      continue;
    }
    rows.push(quantityRow(combined, bucket.match, found.quantity, found.lines, gapStatus(found.quantity, external)));
  }

  if (input.ready && internal.length > 0) {
    for (const [key, group] of byType) {
      if (used.has(key)) continue;
      rows.push({
        id: `internal:${key}`,
        externalItem: '',
        externalDescription: '',
        internalLabel: group.label,
        unit: group.unit,
        externalQuantity: null,
        internalQuantity: group.quantity,
        gap: group.quantity,
        gapPercent: null,
        source: sourceText(group.lines),
        status: 'missing_external',
        matchKind: 'certain',
        typeKey: key.split('|')[0] ?? null,
      });
    }
  }

  const matched = rows.filter((row) => row.status === 'match').length;
  const gaps = rows.filter((row) => row.status === 'higher' || row.status === 'lower').length;
  const missing = rows.filter((row) => row.status === 'missing_external' || row.status === 'missing_internal').length;
  const review = rows.filter((row) => row.status === 'needs_review' || row.status === 'unit_mismatch' || row.status === 'insufficient').length;
  return {
    draft: input.draft,
    partial: !input.ready || input.draft || internal.length === 0,
    ready: input.ready,
    rows,
    summary: {
      checked: rows.length,
      matched,
      gaps,
      missing,
      review,
      complete: input.ready && !input.draft && review === 0,
    },
  };
}

function gapStatus(internal: number, external: number): ComparisonStatus {
  if (Math.abs(internal - external) <= 0.01) return 'match';
  return internal > external ? 'higher' : 'lower';
}

function blankRow(row: ExternalRow, status: ComparisonStatus, match: { kind: MatchKind; typeKey: string | null; label: string }): ComparisonRow {
  return {
    id: row.id,
    externalItem: row.item,
    externalDescription: row.description,
    internalLabel: match.label,
    unit: row.unit,
    externalQuantity: row.quantity,
    internalQuantity: null,
    gap: null,
    gapPercent: null,
    source: '',
    status,
    matchKind: match.kind,
    typeKey: match.typeKey,
  };
}

function quantityRow(
  row: ExternalRow,
  match: { kind: MatchKind; typeKey: string | null; label: string },
  internal: number | null,
  lines: readonly BoqLine[],
  status: ComparisonStatus,
): ComparisonRow {
  const external = row.quantity;
  const gap = internal == null || external == null ? null : round2(internal - external);
  const gapPercent = gap == null || external == null || external === 0 ? null : round2((gap / external) * 100);
  return {
    id: row.id,
    externalItem: row.item,
    externalDescription: row.description,
    internalLabel: match.label,
    unit: row.unit,
    externalQuantity: external,
    internalQuantity: internal,
    gap,
    gapPercent,
    source: sourceText(lines),
    status,
    matchKind: match.kind,
    typeKey: match.typeKey,
  };
}
