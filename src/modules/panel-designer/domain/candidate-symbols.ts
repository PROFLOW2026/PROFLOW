import type { ExtractedSymbol } from './library';

/**
 * Self-drawn candidates. They are not blocks from 3031-SW and they are not verified.
 * RCBO: a breaker contact (the slash) plus a sensing circle, the usual single-line
 * combination for a circuit-breaker with residual-current release in IEC 60617.
 * The standard number of that symbol was not copied, and no terminal number is claimed.
 * Isolator: an open switch gap for pole counts that have no extracted block.
 */
const CANDIDATES: readonly ExtractedSymbol[] = [
  {
    name: 'candidate-rcbo',
    geometryHash: 'candidate-rcbo',
    pathCount: 1,
    attributeTags: [],
    texts: [],
    hint: 'מועמד למפסק משולב לפי סימון IEC 60617. לא בלוק 3031-SW ולא דגם מאומת.',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 96"><path d="M20 2 L20 18 M10 18 L30 18 L30 70 L10 70 Z M14 28 L26 46 M20 52 A 5 5 0 1 1 19.8 52 M20 70 L20 94" fill="none" stroke="currentColor"/></svg>',
  },
  {
    name: 'candidate-isolator',
    geometryHash: 'candidate-isolator',
    pathCount: 1,
    attributeTags: [],
    texts: [],
    hint: 'מועמד למפסק קוטבי שאין לו בלוק שחולץ. פער גלוי במתג, בלי מספר הדק.',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 96"><path d="M20 2 L20 30 M12 30 L30 52 M20 58 L20 94" fill="none" stroke="currentColor"/></svg>',
  },
  {
    name: 'candidate-pushbutton',
    geometryHash: 'candidate-pushbutton',
    pathCount: 1,
    attributeTags: [],
    texts: [],
    hint: 'מועמד ללחצן דלת. עיגול לפי סימון לחצן בשרטוט פיקוד. לא בלוק 3031-SW.',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path d="M20 20 A 8 8 0 1 1 19.8 20" fill="none" stroke="currentColor"/></svg>',
  },
  {
    name: 'candidate-indicator',
    geometryHash: 'candidate-indicator',
    pathCount: 1,
    attributeTags: [],
    texts: [],
    hint: 'מועמד לנורת דלת. לא מחליף את phaseLED שחולץ, ולא אומת.',
    svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path d="M8 20 L32 20 M20 8 L20 32 M20 20 A 6 6 0 1 1 19.8 20" fill="none" stroke="currentColor"/></svg>',
  },
];

export function candidateSymbol(name: string): ExtractedSymbol | undefined {
  return CANDIDATES.find((symbol) => symbol.name === name);
}

export function candidateSymbols(): readonly ExtractedSymbol[] {
  return CANDIDATES;
}
