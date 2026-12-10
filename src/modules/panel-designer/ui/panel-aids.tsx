'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { conduitFill, phaseBalance, spdAid, voltageDrop } from '../domain/calculators';
import { boqLines } from '../domain/document';
import { ESTIMATED_ENVELOPES, railFits } from '../domain/industrial';
import { pricingHandoff } from '../domain/pricing';
import type { PanelDocument } from '../domain/types';

export function PanelAids({
  document,
  onEnvelope,
}: {
  document: PanelDocument;
  onEnvelope: (presetId: string | null) => void;
}) {
  const board = document.boards.find((item) => item.id === document.activeBoardId) ?? document.boards[0];
  const modules = board ? Math.max(...board.rails.map((rail) => rail.modules), 0) : 0;
  const lines = useMemo(() => boqLines(document), [document]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [drop, setDrop] = useState({ currentA: '16', lengthM: '20', sectionMm2: '2.5', voltageV: '230', powerFactor: '1', reactance: '0', temperatureC: '70', system: 'single' as 'single' | 'three' });
  const [fill, setFill] = useState({ conduit: '100', conductors: '10, 10, 10' });
  const [phases, setPhases] = useState({ a: '10', b: '8', c: '12' });
  const [notice, setNotice] = useState('');

  const voltage = voltageDrop({
    system: drop.system,
    currentA: Number(drop.currentA),
    lengthM: Number(drop.lengthM),
    sectionMm2: Number(drop.sectionMm2),
    voltageV: Number(drop.voltageV),
    powerFactor: Number(drop.powerFactor),
    reactanceOhmPerKm: Number(drop.reactance),
    temperatureC: Number(drop.temperatureC),
  });
  const conduit = conduitFill({
    conduitAreaMm2: Number(fill.conduit),
    conductorAreasMm2: fill.conductors.split(/[, ]+/).filter(Boolean).map(Number),
  });
  const balance = phaseBalance([Number(phases.a), Number(phases.b), Number(phases.c)]);
  const surge = spdAid();
  const numericPrices = Object.fromEntries(Object.entries(prices).flatMap(([key, value]) => {
    if (value.trim() === '') return [];
    const parsed = Number(value);
    return Number.isFinite(parsed) ? [[key, parsed] as const] : [];
  }));
  const handoff = pricingHandoff(lines, numericPrices);
  const envelope = board?.envelope ?? null;
  const fit = envelope ? railFits(envelope, modules, 40) : null;

  return (
    <details className="rounded border border-[var(--pf-border)] p-2 text-xs" data-testid="panel-aids">
      <summary>עזרים לא מאומתים</summary>
      <p className="mt-2">{voltage.status}</p>
      <section className="mt-2 grid gap-1">
        <p className="font-medium">מפל מתח</p>
        <label>מערכת
          <select aria-label="מערכת מפל מתח" className="mr-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)]" value={drop.system} onChange={(event) => setDrop((state) => ({ ...state, system: event.target.value === 'three' ? 'three' : 'single' }))}>
            <option value="single">חד־פאזי</option>
            <option value="three">תלת־פאזי</option>
          </select>
        </label>
        <label>זרם <input aria-label="זרם למפל מתח" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={drop.currentA} onChange={(event) => setDrop((state) => ({ ...state, currentA: event.target.value }))} /></label>
        <label>אורך במטר <input aria-label="אורך למפל מתח" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={drop.lengthM} onChange={(event) => setDrop((state) => ({ ...state, lengthM: event.target.value }))} /></label>
        <label>חתך שהוקלד <input aria-label="חתך למפל מתח" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={drop.sectionMm2} onChange={(event) => setDrop((state) => ({ ...state, sectionMm2: event.target.value }))} /></label>
        <label>מתח <input aria-label="מתח למפל מתח" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={drop.voltageV} onChange={(event) => setDrop((state) => ({ ...state, voltageV: event.target.value }))} /></label>
        <p>{voltage.value ?? 'אין תוצאה'}</p>
        {voltage.assumptions.map((line) => <p key={line}>{line}</p>)}
      </section>
      <section className="mt-2">
        <p className="font-medium">מילוי צינור</p>
        <label>שטח צינור <input aria-label="שטח צינור" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={fill.conduit} onChange={(event) => setFill((state) => ({ ...state, conduit: event.target.value }))} /></label>
        <label>שטחי מוליכים <input aria-label="שטחי מוליכים" className="w-28 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={fill.conductors} onChange={(event) => setFill((state) => ({ ...state, conductors: event.target.value }))} /></label>
        <p>{conduit.value ?? 'אין תוצאה'}</p>
        {conduit.assumptions.map((line) => <p key={line}>{line}</p>)}
      </section>
      <section className="mt-2">
        <p className="font-medium">איזון פאזות</p>
        <label>פאזה א <input aria-label="עומס פאזה א" className="w-14 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={phases.a} onChange={(event) => setPhases((state) => ({ ...state, a: event.target.value }))} /></label>
        <label>פאזה ב <input aria-label="עומס פאזה ב" className="w-14 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={phases.b} onChange={(event) => setPhases((state) => ({ ...state, b: event.target.value }))} /></label>
        <label>פאזה ג <input aria-label="עומס פאזה ג" className="w-14 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={phases.c} onChange={(event) => setPhases((state) => ({ ...state, c: event.target.value }))} /></label>
        <p>{balance.value ?? 'אין תוצאה'}</p>
      </section>
      <section className="mt-2">
        <p className="font-medium">מגן ברק</p>
        <p>{surge.value}</p>
        {surge.assumptions.map((line) => <p key={line}>{line}</p>)}
      </section>
      <section className="mt-2" data-testid="industrial-envelope">
        <p className="font-medium">מעטפת ארון משוערת</p>
        <select aria-label="מידת ארון משוערת" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={envelope?.presetId ?? ''} onChange={(event) => onEnvelope(event.target.value || null)}>
          <option value="">בלי מידה</option>
          {ESTIMATED_ENVELOPES.map((item) => <option key={item.presetId} value={item.presetId}>{item.label}</option>)}
        </select>
        {fit ? <p>{fit.fits ? 'המסילה הארוכה נכנסת ברוחב המשוער' : 'המסילה הארוכה חורגת מהרוחב המשוער'} · {fit.note}</p> : <p>לא נבחרה מידה. מידה בלי מקור נשארת משוערת.</p>}
        <p>בחירת מידה מוסיפה ל־DXF שרטוט הרכבה משוער: לוח, תעלות ופסים. אין אביזרי דלת.</p>
      </section>
      <section className="mt-2" data-testid="price-handoff">
        <p className="font-medium">העברת כמויות. בלי חיוב.</p>
        {lines.map((line) => (
          <label key={line.key} className="flex items-center gap-1">
            {line.label} · {line.quantity}
            <input aria-label={`מחיר ${line.label}`} className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={prices[line.key] ?? ''} onChange={(event) => setPrices((state) => ({ ...state, [line.key]: event.target.value }))} />
          </label>
        ))}
        <p>{handoff.total == null ? 'אין סכום עד שכל מחיר מוקלד' : `סכום שהוקלד ${handoff.total}`}</p>
        <Button type="button" variant="secondary" size="sm" onClick={() => {
          void navigator.clipboard?.writeText(handoff.text).then(() => setNotice('השורות הועתקו. לא נוצר חיוב ולא נפתחה הצעה.'), () => setNotice(handoff.text));
        }}>העתקת שורות</Button>
        {notice ? <p role="status">{notice}</p> : null}
      </section>
    </details>
  );
}
