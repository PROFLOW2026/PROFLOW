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
