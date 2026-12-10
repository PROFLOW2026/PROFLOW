'use client';

import { useState } from 'react';
import {
  CALCULATOR_NOTES,
  cableComparison,
  conduitFill,
  loadTotal,
  phaseBalance,
  spdAid,
  voltageDrop,
} from '../domain/calculators';

/**
 * Standalone aids. No board and no project.
 * The tools screen shows this for the same panel permission. Employee and
 * contractor routes do not mount it. There is no app-type check inside.
 */
export function PanelCalculatorArena() {
  const [drop, setDrop] = useState({ currentA: '16', lengthM: '20', sectionMm2: '2.5', voltageV: '230', powerFactor: '1', reactance: '0', temperatureC: '70', system: 'single' as 'single' | 'three' });
  const [loads, setLoads] = useState('10, 8, 12');
  const [fill, setFill] = useState({ conduit: '100', conductors: '10, 10, 10' });
  const [phases, setPhases] = useState({ a: '10', b: '8', c: '12' });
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
  const cables = cableComparison({
    system: drop.system,
    currentA: Number(drop.currentA),
    lengthM: Number(drop.lengthM),
    voltageV: Number(drop.voltageV),
    powerFactor: Number(drop.powerFactor),
    reactanceOhmPerKm: Number(drop.reactance),
    temperatureC: Number(drop.temperatureC),
  });
  const parsedLoads = loads.split(/[, ]+/).filter(Boolean).map((value, index) => ({
    name: `עומס ${index + 1}`,
    amps: Number(value),
    phase: (['a', 'b', 'c'] as const)[index % 3] ?? 'a',
  }));
  const load = loadTotal(parsedLoads);
  const balance = phaseBalance([Number(phases.a), Number(phases.b), Number(phases.c)]);
  const conduit = conduitFill({
    conduitAreaMm2: Number(fill.conduit),
    conductorAreasMm2: fill.conductors.split(/[, ]+/).filter(Boolean).map(Number),
  });
  const surge = spdAid();

  return (
    <section className="flex min-w-0 flex-col gap-3 overflow-x-hidden" data-testid="panel-calculator-arena" dir="rtl">
      <header>
        <h2 className="text-lg font-semibold">מחשבונים הנדסיים</h2>
        <p className="text-sm text-[var(--pf-text-secondary)]">{voltage.status} אין צורך בלוח או בפרויקט.</p>
      </header>
      <article className="grid gap-2 rounded-lg border border-[var(--pf-border)] p-3 text-sm">
        <h3 className="font-medium">מפל מתח והשוואת חתכים</h3>
        <label>מערכת
          <select aria-label="מערכת מחשבון" className="mr-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)]" value={drop.system} onChange={(event) => setDrop((state) => ({ ...state, system: event.target.value === 'three' ? 'three' : 'single' }))}>
            <option value="single">חד־פאזי</option>
            <option value="three">תלת־פאזי</option>
          </select>
        </label>
        <label>זרם באמפר <input aria-label="זרם מחשבון" className="w-20 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={drop.currentA} onChange={(event) => setDrop((state) => ({ ...state, currentA: event.target.value }))} /></label>
        <label>אורך במטר <input aria-label="אורך מחשבון" className="w-20 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={drop.lengthM} onChange={(event) => setDrop((state) => ({ ...state, lengthM: event.target.value }))} /></label>
        <label>חתך שהוקלד בממ״ר <input aria-label="חתך מחשבון" className="w-20 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={drop.sectionMm2} onChange={(event) => setDrop((state) => ({ ...state, sectionMm2: event.target.value }))} /></label>
        <label>מתח בוולט <input aria-label="מתח מחשבון" className="w-20 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={drop.voltageV} onChange={(event) => setDrop((state) => ({ ...state, voltageV: event.target.value }))} /></label>
        <p>פלט: {voltage.value ?? 'אין תוצאה'}</p>
        <p>יחידות: {CALCULATOR_NOTES.voltage.units}</p>
        <p>נוסחה: {CALCULATOR_NOTES.voltage.formula}</p>
        <p>מקור: {CALCULATOR_NOTES.voltage.source}</p>
        <p>מגבלה: {CALCULATOR_NOTES.voltage.limit}</p>
        <p>אימות: {voltage.status}</p>
        <h3 className="font-medium">השוואת חתכים. אין בחירה.</h3>
        {cables.rows.map((row) => <p key={row.sectionMm2}>{row.sectionMm2} ממ״ר · {row.drop ?? 'אין מפל'} · {row.ampsPerMm2} אמפר לממ״ר</p>)}
        <p>יחידות: {CALCULATOR_NOTES.sections.units}</p>
        <p>נוסחה: {CALCULATOR_NOTES.sections.formula}</p>
        <p>מקור: {CALCULATOR_NOTES.sections.source}</p>
        <p>מגבלה: {CALCULATOR_NOTES.sections.limit}</p>
      </article>
      <article className="grid gap-2 rounded-lg border border-[var(--pf-border)] p-3 text-sm">
        <h3 className="font-medium">עומסים ואיזון פאזות</h3>
        <label>עומסים באמפר <input aria-label="עומסי מחשבון" className="w-40 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={loads} onChange={(event) => setLoads(event.target.value)} /></label>
        <p>פלט: {load.value ?? 'אין תוצאה'}</p>
        <p>יחידות: {CALCULATOR_NOTES.loads.units}</p>
        <p>נוסחה: {CALCULATOR_NOTES.loads.formula}</p>
        <p>מקור: {CALCULATOR_NOTES.loads.source}</p>
        <p>מגבלה: {CALCULATOR_NOTES.loads.limit}</p>
        <label>פאזה א <input aria-label="פאזה א מחשבון" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={phases.a} onChange={(event) => setPhases((state) => ({ ...state, a: event.target.value }))} /></label>
        <label>פאזה ב <input aria-label="פאזה ב מחשבון" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={phases.b} onChange={(event) => setPhases((state) => ({ ...state, b: event.target.value }))} /></label>
        <label>פאזה ג <input aria-label="פאזה ג מחשבון" className="w-16 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={phases.c} onChange={(event) => setPhases((state) => ({ ...state, c: event.target.value }))} /></label>
        <p>פלט: {balance.value ?? 'אין תוצאה'}</p>
        <p>יחידות: {CALCULATOR_NOTES.phases.units}</p>
        <p>נוסחה: {CALCULATOR_NOTES.phases.formula}</p>
        <p>מקור: {CALCULATOR_NOTES.phases.source}</p>
        <p>מגבלה: {CALCULATOR_NOTES.phases.limit}</p>
        <p>אימות: {balance.status}</p>
      </article>
      <article className="grid gap-2 rounded-lg border border-[var(--pf-border)] p-3 text-sm">
        <h3 className="font-medium">מילוי צנרת</h3>
        <label>שטח צינור בממ״ר <input aria-label="שטח צינור מחשבון" className="w-20 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={fill.conduit} onChange={(event) => setFill((state) => ({ ...state, conduit: event.target.value }))} /></label>
        <label>שטחי מוליכים <input aria-label="שטחי מוליכים מחשבון" className="w-40 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={fill.conductors} onChange={(event) => setFill((state) => ({ ...state, conductors: event.target.value }))} /></label>
        <p>פלט: {conduit.value ?? 'אין תוצאה'}</p>
        <p>יחידות: {CALCULATOR_NOTES.conduit.units}</p>
        <p>נוסחה: {CALCULATOR_NOTES.conduit.formula}</p>
        <p>מקור: {CALCULATOR_NOTES.conduit.source}</p>
        <p>מגבלה: {CALCULATOR_NOTES.conduit.limit}</p>
      </article>
      <article className="grid gap-2 rounded-lg border border-[var(--pf-border)] p-3 text-sm">
        <h3 className="font-medium">מגן מתח יתר</h3>
        <p>פלט: {surge.value}</p>
        <p>יחידות: {CALCULATOR_NOTES.spd.units}</p>
        <p>נוסחה: {CALCULATOR_NOTES.spd.formula}</p>
        <p>מקור: {CALCULATOR_NOTES.spd.source}</p>
        <p>מגבלה: {CALCULATOR_NOTES.spd.limit}</p>
        <p>אימות: {surge.status}</p>
      </article>
    </section>
  );
}
