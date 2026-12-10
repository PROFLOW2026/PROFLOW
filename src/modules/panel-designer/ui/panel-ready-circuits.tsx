'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { catalogFamilies, composeCatalogItem, familyName, familyOf } from '../domain/catalog';
import {
  applyReadyCircuit,
  CIRCUIT_CATEGORIES,
  CIRCUIT_SYSTEMS,
  previewReady,
  readyCircuits,
  readyModuleCount,
  visibleChoices,
  type ReadyCircuit,
} from '../domain/circuit-library';
import { applyComposition, type TemplatePart } from '../domain/control-templates';
import { activeBoard, deleteCircuit, duplicateCircuit, updateDevice } from '../domain/document';
import type { PanelDocument } from '../domain/types';
import { DeviceFace } from './device-glyph';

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
  const [cable, setCable] = useState('');
  const [busId, setBusId] = useState('');
  const [sectionId, setSectionId] = useState(board.sections[0]?.id ?? '');
  const [railId, setRailId] = useState(board.rails[0]?.id ?? '');
  const [host, setHost] = useState<'din' | 'plate'>('din');
  const [favorites, setFavorites] = useState<string[]>(() => readIds(FAVORITE_KEY));
  const [recent, setRecent] = useState<string[]>(() => readIds(RECENT_KEY));
  const [only, setOnly] = useState<'all' | 'favorite' | 'recent' | 'personal'>('all');
  const [openCircuit, setOpenCircuit] = useState<string | null>(null);

  const spec = templates.find((item) => item.id === picked) ?? templates[0];
  const preview = spec ? previewReady(spec, values) : null;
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
    if (!spec) return;
    const result = applyReadyCircuit(document, {
      templateId: spec.id,
      values,
      description,
      cable,
      busId: busId || null,
      sectionId: sectionId || null,
      railId: railId || null,
      host,
    });
    onApply(result);
    if (!result.ok) return;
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
          <p className="text-xs">{preview.parts.map((part) => part.roleLabel).join(' · ')} · {readyModuleCount(preview.parts)} מודולים{preview.controlSheet ? ' · עם גיליון פיקוד' : ''}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {choices.map((choice) => (
              <label key={choice.id} className="flex flex-col gap-1 text-xs">
                {choice.label}
                <select aria-label={choice.label} className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={values[choice.id] ?? spec.defaults[choice.id] ?? choice.options[0]?.id ?? ''} onChange={(event) => setValues((current) => ({ ...current, [choice.id]: event.target.value }))}>
                  {choice.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
              </label>
            ))}
            <label className="flex flex-col gap-1 text-xs">תיאור המעגל
              <input aria-label="תיאור המעגל" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs">כבל
              <input aria-label="סוג וחתך כבל" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={cable} placeholder="לפי בחירת המשתמש" onChange={(event) => setCable(event.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs">פס מזין
              <select aria-label="פס מזין" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={busId} onChange={(event) => setBusId(event.target.value)}>
                <option value="">בלי חיבור לפס</option>
                {feeders.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">שדה
              <select aria-label="שדה" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
                {board.sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">מסילה
              <select aria-label="מסילה" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1" value={railId} onChange={(event) => setRailId(event.target.value)}>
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
          <Button type="button" size="sm" onClick={add}>הוספה ללוח</Button>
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
