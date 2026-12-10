import type { BoqLine } from './types';

export interface PriceRow {
  readonly key: string;
  readonly label: string;
  readonly quantity: number;
  readonly unitPrice: number | null;
  readonly amount: number | null;
}

export interface PricingHandoff {
  readonly verified: false;
  readonly writes: 'none';
  readonly rows: readonly PriceRow[];
  readonly total: number | null;
  readonly text: string;
}

/**
 * A clipboard payload for an existing quote. It does not create a quote, a charge, or an order.
 * A missing price keeps the total empty so a partial sum is not shown as a price.
 */
export interface QuoteLineDraft {
  readonly description: string;
  readonly quantity: string;
  readonly unit: string;
  readonly unitPriceAmount: string;
  readonly notes: string;
}

export const HANDOFF_MESSAGES = {
  empty: 'אין שורות עם מחיר שהוקלד',
  duplicate: 'ההעברה הזו כבר נשלחה. שנו את השורות או את היעד לפני לחיצה נוספת.',
  quoteMissing: 'ההצעה לא נמצאה',
  quoteId: 'חסר מזהה של הצעה קיימת',
  quoteDenied: 'אין הרשאה להצעות',
  rfqDenied: 'אין הרשאה לרכש',
  quoteFailed: 'ההעברה להצעה לא הושלמה. לא נוצר חיוב.',
  rfqFailed: 'בקשת הספק לא נוצרה. לא נוצרה הזמנה.',
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface HandoffRequest {
  readonly mode: 'new' | 'append' | 'rfq';
  readonly quoteId?: string;
  readonly title: string;
  readonly lines: readonly QuoteLineDraft[];
  readonly supplierNote?: string;
  readonly projectId?: string | null;
  readonly previousFingerprint?: string | null;
}

export interface HandoffPlan {
  readonly ok: true;
  readonly fingerprint: string;
  readonly mode: 'new' | 'append' | 'rfq';
  readonly title: string;
  readonly notes: string;
  readonly lines: readonly QuoteLineDraft[];
  readonly quoteId?: string;
  readonly projectId?: string;
  readonly taxMode: 'none';
  readonly writes: 'draft-quote' | 'draft-rfq';
}

/** A pure plan. It does not open a quote, an RFQ, an order, or a charge. */
export function planPanelHandoff(input: HandoffRequest): { ok: false; message: string } | HandoffPlan {
  if (input.lines.length === 0) return { ok: false, message: HANDOFF_MESSAGES.empty };
  const quoteId = input.quoteId?.trim() ?? '';
  if (input.mode === 'append' && !UUID.test(quoteId)) return { ok: false, message: HANDOFF_MESSAGES.quoteId };
  const projectId = input.projectId && UUID.test(input.projectId) ? input.projectId : undefined;
  const lines = input.lines.map((line) => ({
    ...line,
    description: line.description.slice(0, input.mode === 'rfq' ? 500 : 2000),
  }));
  const fingerprint = [
    input.mode,
    input.mode === 'append' ? quoteId : '',
    ...lines.map((line) => `${line.description}|${line.quantity}|${line.unitPriceAmount}`),
  ].join('\n');
  if (input.previousFingerprint && input.previousFingerprint === fingerprint) {
    return { ok: false, message: HANDOFF_MESSAGES.duplicate };
  }
  const note = [
    input.mode === 'rfq'
      ? 'טיוטת בקשה ממתכנן הלוחות. לא נוצרה הזמנה ולא נוצר חיוב.'
      : 'טיוטה ממתכנן הלוחות. המחירים הוקלדו ולא אומתו. אין חיוב ואין הזמנה.',
    input.supplierNote?.trim() ? `ספק שהוקלד: ${input.supplierNote.trim()}` : '',
  ].filter(Boolean).join(' ');
  return {
    ok: true,
    fingerprint,
    mode: input.mode,
    title: (input.title.trim() || (input.mode === 'rfq' ? 'בקשת הצעת ספק ללוח' : 'כתב כמויות לוח')).slice(0, 200),
    notes: note.slice(0, 5000),
    lines,
    quoteId: input.mode === 'append' ? quoteId : undefined,
    projectId,
    taxMode: 'none',
    writes: input.mode === 'rfq' ? 'draft-rfq' : 'draft-quote',
  };
}

/** Lines ready for an explicit quote or RFQ. Rows without a typed price are left out. */
export function quoteLineDrafts(handoff: PricingHandoff): readonly QuoteLineDraft[] {
  return handoff.rows.flatMap((row) => {
    if (row.unitPrice == null || row.quantity <= 0) return [];
    return [{
      description: row.label,
      quantity: String(row.quantity),
      unit: 'יח',
      unitPriceAmount: String(row.unitPrice),
      notes: 'מחיר שהוקלד במתכנן הלוחות. לא אומת, ואין חיוב.',
    }];
  });
}

export function pricingHandoff(lines: readonly BoqLine[], prices: Readonly<Record<string, number>>): PricingHandoff {
  const rows = lines.map((line) => {
    const typed = prices[line.key];
    const unitPrice = typeof typed === 'number' && Number.isFinite(typed) && typed >= 0 ? typed : null;
    return {
      key: line.key,
      label: line.label,
      quantity: line.quantity,
      unitPrice,
      amount: unitPrice == null ? null : unitPrice * line.quantity,
    };
  });
  const complete = rows.length > 0 && rows.every((row) => row.amount != null);
  const total = complete ? rows.reduce((sum, row) => sum + (row.amount ?? 0), 0) : null;
  const body = rows.map((row) => {
    const price = row.unitPrice == null ? 'בלי מחיר' : String(row.unitPrice);
    const amount = row.amount == null ? 'בלי סכום' : String(row.amount);
    return `${row.label} · כמות ${row.quantity} · מחיר שהוקלד ${price} · ${amount}`;
  });
  const closing = total == null
    ? 'אין סכום. חסר מחיר שהוקלד, ולא נוצר חיוב.'
    : `סכום המחירים שהוקלדו ${total}. זה אינו אימות, ולא נוצר חיוב.`;
  return {
    verified: false,
    writes: 'none',
    rows,
    total,
    text: ['כתב כמויות לוח להעברה ידנית', ...body, closing].join('\n'),
  };
}
