'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { catalogFamilies, composeCatalogItem, familyName, familyOf } from '../domain/catalog';
import {
  applyReadyCircuit,
  cableCores,
  CIRCUIT_CATEGORIES,
  CIRCUIT_SYSTEMS,
  composeCable,
  previewReady,
  railFreeModules,
  readyCircuits,
  readyModuleCount,
  sectionChoices,
  visibleChoices,
  type ReadyCircuit,
} from '../domain/circuit-library';
import { applyComposition, type TemplatePart } from '../domain/control-templates';
import { activeBoard, deleteCircuit, duplicateCircuit, updateDevice } from '../domain/document';
import type { PanelDocument } from '../domain/types';
import { DeviceFace } from './device-glyph';

const PROTECTION = new Set(['phase', 'poles', 'amps', 'curve', 'ka', 'residual', 'rcd', 'rcdPoles', 'aCount', 'aAmps', 'bCount', 'bAmps', 'cCount', 'cAmps', 'phaseStart', 'protector']);
const POWER = new Set(['contactor', 'outputs', 'start', 'overload']);
const CABLE_TYPES = ['NYY', 'NYM', 'XLPE'];

const FAVORITE_KEY = 'exlfy.panel-designer.circuit-favorites';
const RECENT_KEY = 'exlfy.panel-designer.circuit-recent';

function readIds(key: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function ReadyCircuits({
  document,
  personalTemplates,
  selectedIds,
  onApply,
  onPersonal,
}: {
  document: PanelDocument;
  personalTemplates: readonly { id: string; title: string; parts: TemplatePart[] }[];
  selectedIds: readonly string[];
  onApply: (result: { ok: boolean; document: PanelDocument; message?: string }) => void;
  onPersonal: (next: { id: string; title: string; parts: TemplatePart[] }[]) => void;
}) {
  const board = activeBoard(document);
  const templates = readyCircuits();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('הכל');
  const [system, setSystem] = useState('הכל');
  const [picked, setPicked] = useState(templates[0]?.id ?? '');
  const [values, setValues] = useState<Record<string, string>>({});
  const [description, setDescription] = useState('');
  const [copies, setCopies] = useState(1);
  const [controlMode, setControlMode] = useState<'new' | 'existing' | 'group' | 'other'>('new');
  const [controlDeviceId, setControlDeviceId] = useState('');
  const [shareControl, setShareControl] = useState(false);
  const [controlVoltage, setControlVoltage] = useState('');
  const [coilVoltage, setCoilVoltage] = useState('');
  const [supplyKind, setSupplyKind] = useState<'' | 'ac' | 'dc'>('');
  const [cableType, setCableType] = useState('');
  const [cableMaterial, setCableMaterial] = useState('cu');
  const [cableNeutral, setCableNeutral] = useState(true);
  const [cableEarth, setCableEarth] = useState(true);
  const [cableSection, setCableSection] = useState('');
  const [cableManual, setCableManual] = useState('');
  const [busId, setBusId] = useState('');
  const [sectionId, setSectionId] = useState(board.sections[0]?.id ?? '');
  const [railId, setRailId] = useState(board.rails[0]?.id ?? '');
  const [host, setHost] = useState<'din' | 'plate'>('din');
  const [favorites, setFavorites] = useState<string[]>(() => readIds(FAVORITE_KEY));
  const [recent, setRecent] = useState<string[]>(() => readIds(RECENT_KEY));
  const [only, setOnly] = useState<'all' | 'favorite' | 'recent' | 'personal'>('all');
  const [openCircuit, setOpenCircuit] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const railLive = board.rails.some((rail) => rail.id === railId) ? railId : board.rails[0]?.id ?? '';
  const sectionLive = board.sections.some((section) => section.id === sectionId) ? sectionId : board.sections[0]?.id ?? '';

  const spec = templates.find((item) => item.id === picked) ?? templates[0];
  const omitControl = controlMode !== 'new';
  const share = controlMode === 'existing' || controlMode === 'group' || (controlMode === 'new' && shareControl && copies > 1);
  const preview = spec ? previewReady(spec, values, omitControl) : null;
  const restPreview = spec ? previewReady(spec, values, share || omitControl) : null;
  const choices = spec ? visibleChoices(spec, values) : [];
  const text = query.trim();
  const filtered = templates.filter((item) => {
    if (category !== 'הכל' && item.category !== category) return false;
    if (system !== 'הכל' && !item.systems.includes('כללי') && !item.systems.includes(system)) return false;
    if (only === 'favorite' && !favorites.includes(item.id)) return false;
    if (only === 'recent' && !recent.includes(item.id)) return false;
    if (!text) return true;
    return `${item.title} ${item.description} ${item.category}`.includes(text);
  });

  function choose(item: ReadyCircuit) {
    setPicked(item.id);
    setValues({});
    setDescription('');
  }

  function add() {
    if (!spec) {
      setStatus('בחרו מעגל מוכן.');
      return;
    }
    const phase = values.phase ?? spec.defaults.phase ?? '1';
    const count = Number.isFinite(copies) ? Math.max(1, Math.min(50, Math.trunc(copies))) : 1;
    const rail = railLive;
    const section = sectionLive;
    const moved = rail !== railId && rail ? 'המסילה שנבחרה לא נמצאת על הלוח, ונבחרה המסילה הראשונה. ' : '';
    if (rail !== railId) setRailId(rail);
    if (section !== sectionId) setSectionId(section);
    let result: { ok: boolean; document: PanelDocument; message?: string };
    try {
      result = applyReadyCircuit(document, {
        templateId: spec.id,
        values,
        description,
        cable: composeCable({
          type: cableType,
          material: cableMaterial,
          cores: cableCores(phase, cableNeutral, cableEarth),
          section: cableSection,
          manual: cableManual,
        }),
        busId: busId || null,
        sectionId: section || null,
        railId: rail || null,
        host,
        copies: count,
        controlMode,
        controlDeviceId: controlDeviceId || null,
        shareControl,
        controlVoltage,
        coilVoltage: coilVoltage === 'same' ? controlVoltage : coilVoltage,
        controlSupplyKind: supplyKind,
      });
    } catch {
      setStatus('ההוספה נעצרה בגלל נתון חסר. בדקו מסילה, שדה ומא״ז פיקוד.');
      return;
    }
    onApply(result);
    if (!result.ok) {
      const room = board.rails.findIndex((item) => item.id !== rail && railFreeModules(document, item.id) > 0);
      const extra = room >= 0 ? ` יש מקום במסילה ${room + 1}.` : '';
      setStatus(`${moved}${result.message ?? 'הפעולה נדחתה'}${extra}`);
      return;
    }
    const added = activeBoard(result.document).circuits.length - board.circuits.length;
    if (added < 1) {
      setStatus('המעגל לא נוסף. לא השתנה דבר בלוח.');
      return;
    }
    const feeder = busId ? '' : ' לא נבחר פס מזין, והמעגל מופיע בחזית, ברשימה ובגיליון ללא הזנה.';
    setStatus(`${moved}נוספו ${added} מעגלים ללוח.${feeder}`);
    const next = [spec.id, ...recent.filter((id) => id !== spec.id)].slice(0, 8);
    setRecent(next);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  }

  function toggleFavorite(id: string) {
    const next = favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id];
    setFavorites(next);
    window.localStorage.setItem(FAVORITE_KEY, JSON.stringify(next));
  }

  const feeders = [
    ...document.sources.map((source) => ({ id: source.id, label: source.name })),
    ...board.devices
      .filter((device) => ['main', 'rcd', 'rcbo', 'mccb', 'isolator'].includes(familyOf(device)))
      .map((device) => ({ id: device.id, label: `${device.tag} ${familyName(familyOf(device))}` })),
  ];

  return (
    <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-2">
        <input aria-label="חיפוש מעגל" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-2 py-1 text-sm" value={query} placeholder="חיפוש" onChange={(event) => setQuery(event.target.value)} />
        <div className="flex flex-wrap gap-1">
          <select aria-label="קטגוריה" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option>הכל</option>
            {CIRCUIT_CATEGORIES.map((item) => <option key={item}>{item}</option>)}
          </select>
          <select aria-label="סוג מערכת" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={system} onChange={(event) => setSystem(event.target.value)}>
            {CIRCUIT_SYSTEMS.map((item) => <option key={item}>{item}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap gap-1">
          {([['all', 'הכל'], ['favorite', 'מועדפים'], ['recent', 'אחרונים'], ['personal', 'אישיים']] as const).map(([id, label]) => (
            <Button key={id} type="button" size="sm" variant={only === id ? 'primary' : 'ghost'} onClick={() => setOnly(id)}>{label}</Button>
          ))}
        </div>
        <div className="flex max-h-[50vh] flex-col gap-1 overflow-auto">
          {only === 'personal' ? personalTemplates.map((item) => (
            <button key={item.id} type="button" className="rounded border border-[var(--pf-border)] px-2 py-1 text-start text-sm" onClick={() => onApply(applyComposition(document, {
              id: item.id,
              title: item.title,
              kind: 'control',
              sourceNote: 'תבנית אישית שנשמרה בדפדפן. אין סכמת חיבור.',
              disclaimer: 'טיוטה',
              parts: item.parts,
              controlSheet: false,
            }))}>
              {item.title}
            </button>
          )) : filtered.map((item) => (
            <button key={item.id} type="button" className={`rounded border px-2 py-1 text-start text-sm ${item.id === spec?.id ? 'border-[var(--pf-text-primary)]' : 'border-[var(--pf-border)]'}`} onClick={() => choose(item)}>
              <span className="block font-medium">{item.title}</span>
              <span className="text-xs text-[var(--pf-text-secondary)]">{item.category}</span>
            </button>
          ))}
        </div>
      </div>
      {spec && preview && only !== 'personal' ? (
        <div className="flex min-w-0 flex-col gap-2 rounded border border-[var(--pf-border)] p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-medium">{spec.title}</h2>
            <Button type="button" size="sm" variant="ghost" onClick={() => toggleFavorite(spec.id)}>{favorites.includes(spec.id) ? 'במועדפים' : 'מועדף'}</Button>
          </div>
          <p className="text-sm text-[var(--pf-text-secondary)]">{spec.description}</p>
          <p className="text-xs text-[var(--pf-text-secondary)]">{preview.connectionsDefined ? 'הרכב מוצע. אינו אישור עמידה בתקן.' : 'הרכב לעריכה. החיבורים טרם הוגדרו.'}</p>
          <div className="flex flex-wrap gap-1">
            {preview.parts.map((part, index) => (
              <span key={`${part.roleLabel}-${index}`} className="h-16 w-10" title={part.roleLabel}>
                <DeviceFace family={part.family} tag="" poles={part.poles} rating={[part.curve ?? '', part.amps != null ? `${part.amps}A` : '', part.residualMa != null ? `${part.residualMa}mA` : ''].filter(Boolean).join(' ')} />
              </span>
            ))}
          </div>
          <ChoiceGrid title="הגנות" choices={choices.filter((choice) => PROTECTION.has(choice.id))} spec={spec} values={values} onChange={setValues} />
          <ChoiceGrid title="כוח" choices={choices.filter((choice) => POWER.has(choice.id))} spec={spec} values={values} onChange={setValues} />
          <label className="flex max-w-xs flex-col gap-1 text-xs">תיאור המעגל
            <input aria-label="תיאור המעגל" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={description} onChange={(event) => setDescription(event.target.value)} />
          </label>
          {preview?.controlSheet ? <details className="rounded border border-[var(--pf-border)] p-2">
            <summary className="cursor-pointer text-sm">פיקוד</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs">הזנת פיקוד
                <select aria-label="הזנת פיקוד" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={controlMode} onChange={(event) => setControlMode(event.target.value as 'new' | 'existing' | 'group' | 'other')}>
                  <option value="new">מא״ז פיקוד חדש</option>
                  <option value="existing">מא״ז פיקוד קיים</option>
                  <option value="group">קבוצת פיקוד קיימת</option>
                  <option value="other">מקור פיקוד אחר</option>
                </select>
              </label>
              {controlMode === 'existing' ? (
                <label className="flex flex-col gap-1 text-xs">מא״ז בלוח
                  <select aria-label="מא״ז פיקוד קיים" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={controlDeviceId} onChange={(event) => setControlDeviceId(event.target.value)}>
                    <option value="">בחירה</option>
                    {board.devices.filter((device) => familyOf(device) === 'mcb').map((device) => <option key={device.id} value={device.id}>{`${device.tag} ${device.rating.amps ?? ''}A`}</option>)}
                  </select>
                </label>
              ) : null}
              {controlMode === 'group' ? (
                <label className="flex flex-col gap-1 text-xs">קבוצה
                  <select aria-label="קבוצת פיקוד" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={controlDeviceId} onChange={(event) => setControlDeviceId(event.target.value)}>
                    <option value="">בחירה</option>
                    {board.circuits.flatMap((circuit) => {
                      const device = board.devices.find((item) => item.circuitId === circuit.id && item.rating.description === 'מא״ז פיקוד');
                      return device ? [<option key={device.id} value={device.id}>{`${circuit.name} ${device.tag}`}</option>] : [];
                    })}
                  </select>
                </label>
              ) : null}
              {controlMode === 'new' ? (
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={shareControl} onChange={(event) => setShareControl(event.target.checked)} />
                  פיקוד משותף לעותקים
                </label>
              ) : null}
              <label className="flex flex-col gap-1 text-xs">מתח פיקוד
                <select aria-label="מתח פיקוד" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={controlVoltage} onChange={(event) => {
                  const next = event.target.value;
                  setControlVoltage(next);
                  if ((next === '230V' || next === '400V') && !supplyKind) setSupplyKind('ac');
                }}>
                  <option value="">ללא</option>
                  <option value="24V">24V</option>
                  <option value="230V">230V</option>
                  <option value="400V">400V</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">AC או DC
                <select aria-label="סוג הזנת פיקוד" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={supplyKind} onChange={(event) => setSupplyKind(event.target.value === 'dc' ? 'dc' : event.target.value === 'ac' ? 'ac' : '')}>
                  <option value="">לא נבחר</option>
                  <option value="ac">AC</option>
                  <option value="dc">DC</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">מתח סליל
                <select aria-label="מתח סליל" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={coilVoltage} onChange={(event) => setCoilVoltage(event.target.value)}>
                  <option value="">לא נבחר</option>
                  <option value="same">כמתח הפיקוד</option>
                  <option value="24V">24V</option>
                  <option value="230V">230V</option>
                  <option value="400V">400V</option>
                </select>
              </label>
              <ChoiceFields choices={choices.filter((choice) => !PROTECTION.has(choice.id) && !POWER.has(choice.id))} spec={spec} values={values} onChange={setValues} />
            </div>
          </details> : null}
          <details className="rounded border border-[var(--pf-border)] p-2">
            <summary className="cursor-pointer text-sm">כבלים</summary>
            <CableFields
              amps={Number(values.amps ?? spec.defaults.amps ?? '16')}
              phase={values.phase ?? spec.defaults.phase ?? '1'}
              cableType={cableType}
              cableMaterial={cableMaterial}
              cableNeutral={cableNeutral}
              cableEarth={cableEarth}
              cableSection={cableSection}
              cableManual={cableManual}
              onType={setCableType}
              onMaterial={setCableMaterial}
              onNeutral={setCableNeutral}
              onEarth={setCableEarth}
              onSection={setCableSection}
              onManual={setCableManual}
            />
          </details>
          {spec.category !== 'מדידה' ? (
            <details className="rounded border border-[var(--pf-border)] p-2">
              <summary className="cursor-pointer text-sm">מהדקים</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {([
                  ['termPhase', 'מהדק פאזה'],
                  ['termNeutral', 'מהדק אפס'],
                  ['termEarth', 'מהדק הארקה'],
                  ['termMulti', 'מהדק רב־קומתי'],
                  ['termFixed', 'יציאה קבועה'],
                  ['termSwitched', 'יציאה נשלטת'],
                ] as const).map(([id, label]) => (
                  <label key={id} className="flex flex-col gap-1 text-xs">{label}
                    <select aria-label={label} className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={values[id] ?? 'no'} onChange={(event) => setValues((current) => ({ ...current, [id]: event.target.value }))}>
                      <option value="no">בלי</option>
                      <option value="yes">עם</option>
                    </select>
                  </label>
                ))}
                <label className="flex flex-col gap-1 text-xs">מספר מהדקים
                  <input aria-label="מספר מהדקים" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" inputMode="numeric" value={values.termCount ?? '1'} onChange={(event) => setValues((current) => ({ ...current, termCount: event.target.value }))} />
                </label>
                <label className="flex flex-col gap-1 text-xs">סימון
                  <input aria-label="סימון מהדק" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={values.termMark ?? ''} onChange={(event) => setValues((current) => ({ ...current, termMark: event.target.value }))} />
                </label>
                <label className="flex flex-col gap-1 text-xs">תיאור יציאה
                  <input aria-label="תיאור יציאה" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={values.termNote ?? ''} onChange={(event) => setValues((current) => ({ ...current, termNote: event.target.value }))} />
                </label>
                {values.termSwitched === 'yes' && preview && !preview.parts.some((part) => part.family === 'contactor' || part.family === 'timer' || part.family === 'step' || part.family === 'photocell' || part.family === 'presence') ? (
                  <p className="text-xs sm:col-span-2">יציאה נשלטת תתווסף רק כשיש אביזר ממתג במעגל.</p>
                ) : null}
              </div>
            </details>
          ) : null}
          <details className="rounded border border-[var(--pf-border)] p-2">
            <summary className="cursor-pointer text-sm">מיקום</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs">פס מזין
                <select aria-label="פס מזין" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={busId} onChange={(event) => setBusId(event.target.value)}>
                  <option value="">בלי חיבור לפס</option>
                  {feeders.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">שדה
                <select aria-label="שדה" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={sectionLive} onChange={(event) => setSectionId(event.target.value)}>
                  {board.sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">מסילה
                <select aria-label="מסילה" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={railLive} onChange={(event) => setRailId(event.target.value)}>
                  {board.rails.map((rail, index) => <option key={rail.id} value={rail.id}>{`מסילה ${index + 1}`}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs">מיקום
                <select aria-label="מיקום הרכבה" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={host} onChange={(event) => setHost(event.target.value === 'plate' ? 'plate' : 'din')}>
                  <option value="din">מסילה</option>
                  <option value="plate">פלטת הרכבה</option>
                </select>
              </label>
            </div>
          </details>
          <div className="sticky bottom-0 flex flex-wrap items-end gap-2 bg-[var(--pf-surface)] py-2">
            <label className="flex flex-col gap-1 text-xs">כמות עותקים
              <input aria-label="כמות עותקים" className="w-20 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" inputMode="numeric" value={String(copies)} onChange={(event) => setCopies(Math.max(1, Math.min(50, Number(event.target.value) || 1)))} />
            </label>
            <Button type="button" size="sm" onClick={add}>הוספה ללוח</Button>
            {status ? <p role="status" className="text-sm">{status}</p> : null}
            {preview && restPreview ? <FitLine copies={copies} first={preview.parts} rest={restPreview.parts} circuits={preview.circuits * copies} free={railFreeModules(document, railLive || null)} /> : null}
          </div>
        </div>
      ) : null}
      <div className="flex flex-col gap-1 lg:col-span-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium">מעגלים על הלוח</p>
          <Button type="button" size="sm" variant="secondary" onClick={() => {
            const chosen = board.devices.filter((device) => selectedIds.includes(device.id));
            if (chosen.length === 0) return;
            const next = [...personalTemplates, {
              id: `personal-${personalTemplates.length + 1}`,
              title: `ההרכב שלי ${personalTemplates.length + 1}`,
              parts: chosen.map((device) => ({
                family: familyOf(device),
                poles: device.poles,
                amps: device.rating.amps,
                curve: device.rating.curve,
                residualMa: device.rating.residualMa,
                kiloAmps: device.rating.kiloAmps,
                roleLabel: device.tag,
              })),
            }];
            onPersonal(next);
          }}>שמירה כתבנית אישית</Button>
        </div>
        {board.circuits.map((circuit) => (
          <div key={circuit.id} className="rounded border border-[var(--pf-border)] p-2 text-xs">
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" className="font-medium" onClick={() => setOpenCircuit(openCircuit === circuit.id ? null : circuit.id)}>{circuit.name}</button>
              <Button type="button" size="sm" variant="ghost" onClick={() => onApply(duplicateCircuit(document, circuit.id))}>שכפול</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => onApply(deleteCircuit(document, circuit.id))}>מחיקה</Button>
            </div>
            {openCircuit === circuit.id ? board.devices.filter((device) => device.circuitId === circuit.id).map((device) => (
              <label key={device.id} className="mt-1 flex items-center gap-2">
                {device.tag}
                <select aria-label={`החלפת ${device.tag}`} className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={familyOf(device)} onChange={(event) => {
                  const family = catalogFamilies().find((item) => item.family === event.target.value)?.family;
                  if (!family) return;
                  const item = composeCatalogItem({ family, poles: device.poles, amps: device.rating.amps, curve: device.rating.curve, residualMa: device.rating.residualMa, kiloAmps: device.rating.kiloAmps });
                  onApply(updateDevice(document, device.id, {
                    libraryItemId: item.id,
                    poles: item.poles,
                    widthModules: item.widthModules,
                    rating: { ...device.rating, amps: item.amps, curve: item.curve, residualMa: item.residualMa, kiloAmps: item.kiloAmps },
                  }));
                }}>
                  {catalogFamilies().map((item) => <option key={item.family} value={item.family}>{familyName(item.family)}</option>)}
                </select>
              </label>
            )) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function ChoiceGrid({
  title,
  choices,
  spec,
  values,
  onChange,
}: {
  title: string;
  choices: ReturnType<typeof visibleChoices>;
  spec: ReadyCircuit;
  values: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}) {
  if (choices.length === 0) return null;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <p className="text-sm sm:col-span-2">{title}</p>
      <ChoiceFields choices={choices} spec={spec} values={values} onChange={onChange} />
    </div>
  );
}

function ChoiceFields({
  choices,
  spec,
  values,
  onChange,
}: {
  choices: ReturnType<typeof visibleChoices>;
  spec: ReadyCircuit;
  values: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}) {
  return (
    <>
      {choices.map((choice) => (
        <label key={choice.id} className="flex flex-col gap-1 text-xs">
          {choice.label}
          <select aria-label={choice.label} className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={values[choice.id] ?? spec.defaults[choice.id] ?? choice.options[0]?.id ?? ''} onChange={(event) => onChange({ ...values, [choice.id]: event.target.value })}>
            {choice.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>
      ))}
    </>
  );
}

function CableFields(props: {
  amps: number;
  phase: string;
  cableType: string;
  cableMaterial: string;
  cableNeutral: boolean;
  cableEarth: boolean;
  cableSection: string;
  cableManual: string;
  onType: (value: string) => void;
  onMaterial: (value: string) => void;
  onNeutral: (value: boolean) => void;
  onEarth: (value: boolean) => void;
  onSection: (value: string) => void;
  onManual: (value: string) => void;
}) {
  const amps = Number.isFinite(props.amps) ? props.amps : 16;
  const sections = sectionChoices(amps);
  const cores = cableCores(props.phase, props.cableNeutral, props.cableEarth);
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-xs">סוג
        <select aria-label="סוג כבל" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={props.cableType} onChange={(event) => props.onType(event.target.value)}>
          <option value="">ללא סוג</option>
          {CABLE_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs">מוליך
        <select aria-label="חומר מוליך" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={props.cableMaterial} onChange={(event) => props.onMaterial(event.target.value)}>
          <option value="cu">נחושת</option>
          <option value="al">אלומיניום</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={props.cableNeutral} onChange={(event) => props.onNeutral(event.target.checked)} />
        מוליך אפס
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={props.cableEarth} onChange={(event) => props.onEarth(event.target.checked)} />
        מוליך הארקה
      </label>
      <label className="flex flex-col gap-1 text-xs">חתך
        <select aria-label="חתך כבל" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={props.cableSection} onChange={(event) => props.onSection(event.target.value)}>
          <option value="">בחרו חתך</option>
          {sections.map((section) => <option key={section} value={String(section)}>{`${cores}×${section}`}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs">הזנה ידנית
        <input aria-label="הזנת כבל ידנית" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={props.cableManual} onChange={(event) => props.onManual(event.target.value)} />
      </label>
      <p className="text-xs text-[var(--pf-text-secondary)] sm:col-span-2">ערכי התחלה לבורר. לא טבלת העמסה.</p>
    </div>
  );
}

function FitLine({ copies, first, rest, circuits, free }: { copies: number; first: readonly TemplatePart[]; rest: readonly TemplatePart[]; circuits: number; free: number }) {
  const modules = readyModuleCount(first) + readyModuleCount(rest) * Math.max(0, copies - 1);
  const devices = first.length + rest.length * Math.max(0, copies - 1);
  const short = modules > free;
  return <p className="text-xs">{`${devices} אביזרים · ${modules} מודולים · ${circuits} מעגלים · פנוי ${free}${short ? ' · אין מספיק מקום' : ''}`}</p>;
}
