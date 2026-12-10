import extracted from '../library/extracted-symbols.json';
import { candidateSymbol } from './candidate-symbols';
import type { PanelDocument, SymbolStatus } from './types';

export interface ExtractedSymbol {
  readonly name: string;
  readonly geometryHash: string;
  readonly pathCount: number;
  readonly svg: string;
  readonly attributeTags: readonly string[];
  readonly texts: readonly string[];
  /** A hint for the approval screen. It is not a verified family. */
  readonly hint: string | null;
}

const HINTS: Record<string, string> = {
  'S-STRIP': 'כותרת גיליון, לא אביזר',
  DOT: 'סימון, לא אביזר',
  _Oblique: 'קו עזר, לא אביזר',
  LU24: 'גיאומטריה דלה',
  'BUSBAR-0': 'בלוק ריק',
  numberOfLine: 'מספור קו',
  contact: 'פרימיטיב מגע',
  contctor: 'מלבן מגען. לא לאחד עם TC למרות טביעה זהה',
  TC: 'מלבן. לא לאחד עם contctor',
};

export const EXTRACTED_SOURCE_FILE = extracted.sourceFile;

export function extractedSymbols(): readonly ExtractedSymbol[] {
  return extracted.blocks.map((block) => ({
    name: block.name,
    geometryHash: block.geometryHash,
    pathCount: block.pathCount,
    svg: block.svg,
    attributeTags: block.attributeTags,
    texts: block.texts,
    hint: HINTS[block.name] ?? null,
  }));
}

export function symbolByName(name: string): ExtractedSymbol | undefined {
  return extractedSymbols().find((symbol) => symbol.name === name) ?? candidateSymbol(name);
}

export function symbolStatus(document: PanelDocument, name: string): SymbolStatus {
  return document.approvals[name] ?? 'extracted';
}

export function geometryGroups(): readonly { hash: string; names: readonly string[] }[] {
  const groups = new Map<string, string[]>();
  for (const symbol of extractedSymbols()) {
    const names = groups.get(symbol.geometryHash) ?? [];
    names.push(symbol.name);
    groups.set(symbol.geometryHash, names);
  }
  return [...groups.entries()]
    .filter(([, names]) => names.length > 1)
    .map(([hash, names]) => ({ hash, names }));
}

/** Generic module width for the DIN face. Always estimated until a model is verified. */
export function estimatedPlacement(name: string): { poles: number; widthModules: number } {
  if (name.startsWith('4P')) return { poles: 4, widthModules: 4 };
  if (name.startsWith('3P') || name.startsWith('3X')) return { poles: 3, widthModules: 3 };
  if (name.startsWith('2P')) return { poles: 2, widthModules: 2 };
  return { poles: 1, widthModules: 1 };
}
