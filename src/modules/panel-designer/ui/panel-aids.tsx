'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { handoffPanelQuoteAction, handoffPanelRfqAction, listPanelPriceHintsAction } from '../application/actions';
import { cableComparison, conduitFill, loadTotal, phaseBalance, spdAid, voltageDrop } from '../domain/calculators';
import { boqLines } from '../domain/document';
import { addDoorDevice, customEnvelope, doorDevicesOverlap, envelopeById, ESTIMATED_ENVELOPES, moveDoorDevice, railFits } from '../domain/industrial';
import { planPanelHandoff, pricingHandoff, quoteLineDrafts } from '../domain/pricing';
import type { BoardEnvelope, PanelDocument } from '../domain/types';

export function PanelAids({
  document,
  onEnvelope,
  mode = 'all',
}: {
  document: PanelDocument;
  onEnvelope: (envelope: BoardEnvelope | null) => void;
  /** Calculators stay out of the drawing. Cabinet size stays with the cabinet settings. */
  mode?: 'all' | 'calculators' | 'envelope';
}) {
  const board = document.boards.find((item) => item.id === document.activeBoardId) ?? document.boards[0];
  const modules = board ? Math.max(...board.rails.map((rail) => rail.modules), 0) : 0;
  const lines = useMemo(() => boqLines(document), [document]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [drop, setDrop] = useState({ currentA: '16', lengthM: '20', sectionMm2: '2.5', voltageV: '230', powerFactor: '1', reactance: '0', temperatureC: '70', system: 'single' as 'single' | 'three' });
  const [fill, setFill] = useState({ conduit: '100', conductors: '10, 10, 10' });
  const [phases, setPhases] = useState({ a: '10', b: '8', c: '12' });
  const [notice, setNotice] = useState('');
  const [size, setSize] = useState({ width: '800', height: '2000', depth: '400', duct: '40', plate: '20' });
  const [loads, setLoads] = useState('10, 8, 12');
  const [quoteId, setQuoteId] = useState('');
  const [supplier, setSupplier] = useState('');
  const [hints, setHints] = useState<{ id: string; name: string; unitPrice: string | null }[]>([]);
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [handoffMark, setHandoffMark] = useState<string | null>(null);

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
  const cables = cableComparison({
    system: drop.system,
    currentA: Number(drop.currentA),
    lengthM: Number(drop.lengthM),
    voltageV: Number(drop.voltageV),
    powerFactor: Number(drop.powerFactor),
    reactanceOhmPerKm: Number(drop.reactance),
    temperatureC: Number(drop.temperatureC),
  });
  const loadsResult = loadTotal(loads.split(/[, ]+/).filter(Boolean).map((value, index) => ({
    name: `עומס ${index + 1}`,
    amps: Number(value),
    phase: (['a', 'b', 'c'] as const)[index % 3] ?? 'a',
  })));
  const numericPrices = Object.fromEntries(Object.entries(prices).flatMap(([key, value]) => {
    if (value.trim() === '') return [];
    const parsed = Number(value);
    return Number.isFinite(parsed) ? [[key, parsed] as const] : [];
  }));
  const handoff = pricingHandoff(lines, numericPrices);
  const envelope = board?.envelope ?? null;
  const fit = envelope ? railFits(envelope, modules, envelope.ductMm ?? 40) : null;

  const calculators = mode !== 'envelope';
  const envelopeEditor = mode !== 'calculators';
  return (
    <div className="text-xs" data-testid={mode === 'envelope' ? undefined : 'panel-aids'}>
      {calculators ? <p className="mb-2 text-[var(--pf-text-secondary)]">מחשבונים ותמחור. נפרד מתכנון הלוח. תוצאה לא מאומתת אינה המלצת ציוד.</p> : null}
      {calculators ? <p className="mt-2">{voltage.status}</p> : null}
      {calculators ? (<>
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
        <p className="font-medium">השוואת חתכים. אין בחירה.</p>
        {cables.rows.map((row) => <p key={row.sectionMm2}>{row.sectionMm2} ממ״ר · {row.drop ?? 'אין מפל'} · {row.ampsPerMm2} אמפר לממ״ר</p>)}
        {cables.assumptions.map((line) => <p key={line}>{line}</p>)}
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
        <p className="font-medium">עומסים</p>
        <label>עומסים באמפר <input aria-label="עומסים" className="w-28 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={loads} onChange={(event) => setLoads(event.target.value)} /></label>
        <p>{loadsResult.value ?? 'אין תוצאה'}</p>
      </section>
      <section className="mt-2">
        <p className="font-medium">מגן ברק</p>
        <p>{surge.value}</p>
        {surge.assumptions.map((line) => <p key={line}>{line}</p>)}
      </section>
      </>) : null}
      {envelopeEditor ? <section className="mt-2" data-testid="industrial-envelope">
        <p className="font-medium">מעטפת ארון משוערת</p>
        <select aria-label="מידת ארון משוערת" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={envelope?.presetId && envelope.presetId !== 'custom' ? envelope.presetId : ''} onChange={(event) => onEnvelope(envelopeById(event.target.value || null))}>
          <option value="">בלי מידה</option>
          {ESTIMATED_ENVELOPES.map((item) => <option key={item.presetId} value={item.presetId}>{item.label}</option>)}
        </select>
        <label>רוחב <input aria-label="רוחב ארון" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={size.width} onChange={(event) => setSize((state) => ({ ...state, width: event.target.value }))} /></label>
        <label>גובה <input aria-label="גובה ארון" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={size.height} onChange={(event) => setSize((state) => ({ ...state, height: event.target.value }))} /></label>
        <label>עומק <input aria-label="עומק ארון" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={size.depth} onChange={(event) => setSize((state) => ({ ...state, depth: event.target.value }))} /></label>
        <label>תעלה <input aria-label="רוחב תעלה" className="w-14 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={size.duct} onChange={(event) => setSize((state) => ({ ...state, duct: event.target.value }))} /></label>
        <label>פלטה <input aria-label="שולי פלטה" className="w-14 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={size.plate} onChange={(event) => setSize((state) => ({ ...state, plate: event.target.value }))} /></label>
        <Button type="button" variant="secondary" size="sm" onClick={() => onEnvelope(customEnvelope({ widthMm: Number(size.width), heightMm: Number(size.height), depthMm: Number(size.depth), ductMm: Number(size.duct), plateInsetMm: Number(size.plate) }))}>מידת ארון חופשית</Button>
        <Button type="button" variant="secondary" size="sm" disabled={!envelope} onClick={() => { if (envelope) onEnvelope(addDoorDevice(envelope, 'לחצן')); }}>אביזר דלת</Button>
        {envelope && (envelope.doorDevices?.length ?? 0) > 1 ? <p>{doorDevicesOverlap(envelope) ? 'יש חפיפה בין אביזרי הדלת.' : 'אין חפיפה בין אביזרי הדלת שהוצבו.'}</p> : null}
        {(envelope?.doorDevices ?? []).map((device) => (
          <label key={device.id}>הזזת {device.label}
            <input aria-label={`מיקום ${device.label}`} className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" defaultValue={device.xMm} onBlur={(event) => { if (envelope) onEnvelope(moveDoorDevice(envelope, device.id, Number(event.target.value), device.yMm)); }} />
          </label>
        ))}
        {fit ? <p>{fit.fits ? 'המסילה הארוכה נכנסת ברוחב המשוער' : 'המסילה הארוכה חורגת מהרוחב המשוער'} · {fit.note}</p> : <p>לא נבחרה מידה. מידה בלי מקור נשארת משוערת.</p>}
        <p>בחירת מידה מוסיפה ל־DXF שרטוט הרכבה משוער וגיליון דלת. אביזר דלת מופיע רק אחרי שהוצב, והמידה נשארת משוערת.</p>
      </section> : null}
      {calculators ? <section className="mt-2" data-testid="price-handoff">
        <p className="font-medium">העברת כמויות. בלי חיוב.</p>
        {lines.map((line) => (
          <label key={line.key} className="flex items-center gap-1">
            {line.label} · {line.quantity}
            <input aria-label={`מחיר ${line.label}`} className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={prices[line.key] ?? ''} onChange={(event) => setPrices((state) => ({ ...state, [line.key]: event.target.value }))} />
          </label>
        ))}
        <p>{handoff.total == null ? 'אין סכום עד שכל מחיר מוקלד' : `סכום שהוקלד ${handoff.total}`}</p>
        <label>מזהה הצעה קיימת <input aria-label="מזהה הצעה" className="w-40 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={quoteId} onChange={(event) => setQuoteId(event.target.value)} /></label>
        <label>שם ספק <input aria-label="שם ספק" className="w-28 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={supplier} onChange={(event) => setSupplier(event.target.value)} /></label>
        <Button type="button" variant="secondary" size="sm" onClick={() => {
          void listPanelPriceHintsAction().then((result) => { if (result.ok) setHints(result.value); });
        }}>טעינת מחירון</Button>
        {hints.map((hint) => <p key={hint.id}>{hint.name}{hint.unitPrice ? ` · ${hint.unitPrice}` : ''}</p>)}
        <Button type="button" variant="secondary" size="sm" onClick={() => {
          void navigator.clipboard?.writeText(handoff.text).then(() => setNotice('השורות הועתקו. לא נוצר חיוב ולא נפתחה הצעה.'), () => setNotice(handoff.text));
        }}>העתקת שורות</Button>
        <Button type="button" size="sm" disabled={handoffBusy} onClick={() => {
          const lines = quoteLineDrafts(handoff);
          const plan = planPanelHandoff({ mode: 'new', title: document.name || 'כתב כמויות לוח', lines, supplierNote: supplier, projectId: document.projectId, previousFingerprint: handoffMark });
          if (!plan.ok) { setNotice(plan.message); return; }
          setHandoffBusy(true);
          void handoffPanelQuoteAction({ ...plan, previousFingerprint: handoffMark }).then((result) => {
            setHandoffBusy(false);
            if (result.ok) setHandoffMark(plan.fingerprint);
            setNotice(result.ok ? 'נוצרה הצעת טיוטה. לא נוצר חיוב.' : result.message);
          });
        }}>הצעת טיוטה חדשה</Button>
        <Button type="button" variant="secondary" size="sm" disabled={handoffBusy} onClick={() => {
          const lines = quoteLineDrafts(handoff);
          const plan = planPanelHandoff({ mode: 'append', quoteId, title: document.name, lines, supplierNote: supplier, previousFingerprint: handoffMark });
          if (!plan.ok) { setNotice(plan.message); return; }
          setHandoffBusy(true);
          void handoffPanelQuoteAction({ ...plan, previousFingerprint: handoffMark }).then((result) => {
            setHandoffBusy(false);
            if (result.ok) setHandoffMark(plan.fingerprint);
            setNotice(result.ok ? 'השורות נוספו להצעה הקיימת. לא נוצר חיוב.' : result.message);
          });
        }}>הוספה להצעה</Button>
        <Button type="button" variant="secondary" size="sm" disabled={handoffBusy} onClick={() => {
          const lines = quoteLineDrafts(handoff);
          const plan = planPanelHandoff({ mode: 'rfq', title: document.name || 'בקשת הצעת ספק ללוח', lines, supplierNote: supplier, projectId: document.projectId, previousFingerprint: handoffMark });
          if (!plan.ok) { setNotice(plan.message); return; }
          setHandoffBusy(true);
          void handoffPanelRfqAction({ ...plan, previousFingerprint: handoffMark }).then((result) => {
            setHandoffBusy(false);
            if (result.ok) setHandoffMark(plan.fingerprint);
            setNotice(result.ok ? 'נוצרה בקשת ספק בטיוטה. לא נוצרה הזמנה.' : result.message);
          });
        }}>בקשת ספק כטיוטה</Button>
        {notice ? <p role="status">{notice}</p> : null}
      </section> : null}
    </div>
  );
}
