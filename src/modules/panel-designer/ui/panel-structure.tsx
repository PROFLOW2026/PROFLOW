'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { CommandResult } from '../domain/document';
import {
  FIELD_TEMPLATE_KEY,
  fieldTemplateFromSections,
  parseFieldTemplates,
  type FieldTemplate,
} from '../domain/field-templates';
import { arrangeBoard } from '../domain/installation';
import {
  addField,
  addFieldDoor,
  addFieldDuct,
  addFieldPartition,
  addFieldZone,
  moveDeviceToField,
  reorderFields,
  setDeviceLocked,
  setFieldSize,
  setLineupGaps,
} from '../domain/physical';
import type { ArrangementMethod } from '../domain/types';
import type { PanelDocument } from '../domain/types';

export function PanelStructure({
  document,
  onApply,
}: {
  document: PanelDocument;
  onApply: (result: CommandResult) => void;
}) {
  const board = document.boards.find((item) => item.id === document.activeBoardId) ?? document.boards[0];
  const [name, setName] = useState('שדה');
  const [width, setWidth] = useState(800);
  const [height, setHeight] = useState(2000);
  const [depth, setDepth] = useState(600);
  const [templateName, setTemplateName] = useState('');
  if (!board) return null;
  const current = board;

  function readTemplates(): FieldTemplate[] {
    if (typeof window === 'undefined') return [];
    return parseFieldTemplates(window.localStorage.getItem(FIELD_TEMPLATE_KEY) ?? '[]');
  }

  function saveTemplate() {
    const template = fieldTemplateFromSections(templateName, current.sections, current.lineup);
    if (!template || typeof window === 'undefined') return;
    const next = [...readTemplates().filter((item) => item.name !== template.name), template];
    window.localStorage.setItem(FIELD_TEMPLATE_KEY, JSON.stringify(next));
    const blob = new Blob([JSON.stringify(next, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement('a');
    link.href = url;
    link.download = 'field-templates.json';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 text-xs" data-testid="field-structure">
      <p className="text-[var(--pf-text-secondary)]">כל שדה שומר את המידות שלו. שינוי מידה לא מזיז ציוד. אם הציוד יוצא מהשדה, השינוי נדחה.</p>
      <div className="flex flex-wrap items-end gap-1">
        <label>סידור
          <select id="arrangement-method" className="rounded border border-[var(--pf-border)] px-1" defaultValue={current.arrangementMethod ?? 'compact'}>
            <option value="compact">קומפקטי</option>
            <option value="balanced">מאוזן בשדה</option>
            <option value="groups">לפי קבוצות מעגלים</option>
            <option value="manual">ידני</option>
          </select>
        </label>
        <label>מרווח אזורים מ״מ
          <input id="zone-gap" className="w-14 rounded border border-[var(--pf-border)] px-1" type="number" defaultValue={current.zoneGapMm ?? 24} />
        </label>
        <Button type="button" size="sm" variant="secondary" onClick={() => {
          const method = (window.document.getElementById('arrangement-method') as HTMLSelectElement | null)?.value as ArrangementMethod | undefined;
          const gap = Number((window.document.getElementById('zone-gap') as HTMLInputElement | null)?.value);
          if (!method) return;
          const next = arrangeBoard({ ...current, zoneGapMm: Number.isFinite(gap) ? gap : 24 }, method);
          onApply({ ok: true, document: { ...document, boards: document.boards.map((item) => item.id === current.id ? next : item) } });
        }}>החלת סידור</Button>
      </div>
      <p className="text-[var(--pf-text-secondary)]">הסידור רץ רק בלחיצה. ציוד נעול, מעגל ידני ושדה נעול נשארים במקומם. ציוד לא עובר לשדה אחר. מסילות שהוגדרו נשארות. המרווח הוא העדפת סידור בין אזורים, לא אישור תקני.</p>
      {board.sections.map((section) => (
        <fieldset key={section.id} className="flex min-w-0 flex-wrap items-end gap-1 border border-[var(--pf-border)] p-2">
          <legend className="px-1">{section.name}</legend>
          <label>שם<input className="w-28 rounded border border-[var(--pf-border)] px-1" defaultValue={section.name} id={`field-name-${section.id}`} /></label>
          <label>רוחב<input className="w-16 rounded border border-[var(--pf-border)] px-1" type="number" defaultValue={section.widthMm ?? ''} id={`field-w-${section.id}`} /></label>
          <label>גובה<input className="w-16 rounded border border-[var(--pf-border)] px-1" type="number" defaultValue={section.heightMm ?? ''} id={`field-h-${section.id}`} /></label>
          <label>עומק<input className="w-16 rounded border border-[var(--pf-border)] px-1" type="number" defaultValue={section.depthMm ?? ''} id={`field-d-${section.id}`} /></label>
          <Button type="button" size="sm" variant="secondary" onClick={() => {
            const read = (suffix: string) => (window.document.getElementById(`field-${suffix}-${section.id}`) as HTMLInputElement | null)?.value ?? '';
            onApply(setFieldSize(document, {
              sectionId: section.id,
              name: read('name'),
              widthMm: read('w') === '' ? null : Number(read('w')),
              heightMm: read('h') === '' ? null : Number(read('h')),
              depthMm: read('d') === '' ? null : Number(read('d')),
            }));
          }}>שמירת מידות</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onApply(addFieldDoor(document, section.id, 'full'))}>דלת</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onApply(addFieldDuct(document, section.id))}>תעלה</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onApply(addFieldPartition(document, section.id, 'מחיצה'))}>מחיצה</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onApply(addFieldZone(document, section.id, 'spare', 'אזור'))}>אזור</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => {
            const ordered = [...current.sections].sort((a, b) => a.order - b.order);
            const index = ordered.findIndex((item) => item.id === section.id);
            if (index <= 0) return;
            const ids = ordered.map((item) => item.id);
            const previous = ids[index - 1]!;
            ids[index - 1] = ids[index]!;
            ids[index] = previous;
            onApply(reorderFields(document, ids));
          }}>הזזה בסדר</Button>
        </fieldset>
      ))}
      <div className="flex flex-wrap items-end gap-1">
        <label>שדה חדש<input className="w-28 rounded border border-[var(--pf-border)] px-1" value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>רוחב<input className="w-16 rounded border border-[var(--pf-border)] px-1" type="number" value={width} onChange={(event) => setWidth(Number(event.target.value))} /></label>
        <label>גובה<input className="w-16 rounded border border-[var(--pf-border)] px-1" type="number" value={height} onChange={(event) => setHeight(Number(event.target.value))} /></label>
        <label>עומק<input className="w-16 rounded border border-[var(--pf-border)] px-1" type="number" value={depth} onChange={(event) => setDepth(Number(event.target.value))} /></label>
        <Button type="button" size="sm" onClick={() => onApply(addField(document, { name, widthMm: width, heightMm: height, depthMm: depth, modules: 12, rows: 2 }))}>הוספת שדה</Button>
      </div>
      <div className="flex flex-wrap items-end gap-1">
        <label>רווח<input className="w-16 rounded border border-[var(--pf-border)] px-1" type="number" defaultValue={board.lineup?.gapMm ?? 0} id="lineup-gap" /></label>
        <label>מחיצה<input className="w-16 rounded border border-[var(--pf-border)] px-1" type="number" defaultValue={board.lineup?.partitionMm ?? 0} id="lineup-part" /></label>
        <Button type="button" size="sm" variant="secondary" onClick={() => {
          const gap = Number((window.document.getElementById('lineup-gap') as HTMLInputElement | null)?.value);
          const part = Number((window.document.getElementById('lineup-part') as HTMLInputElement | null)?.value);
          onApply(setLineupGaps(document, gap, part, board.lineup?.arrangement ?? 'row'));
        }}>עדכון רווחים</Button>
      </div>
      <div className="flex flex-wrap items-end gap-1">
        <label>ציוד
          <select className="rounded border border-[var(--pf-border)] px-1" id="move-device" defaultValue="">
            <option value="">בחירה</option>
            {board.devices.map((device) => <option key={device.id} value={device.id}>{device.tag}{device.placementLocked ? ' · נעול' : ''}</option>)}
          </select>
        </label>
        <label>אל שדה
          <select className="rounded border border-[var(--pf-border)] px-1" id="move-field" defaultValue={board.sections[0]?.id ?? ''}>
            {board.sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
          </select>
        </label>
        <Button type="button" size="sm" variant="secondary" onClick={() => {
          const deviceId = (window.document.getElementById('move-device') as HTMLSelectElement | null)?.value ?? '';
          const sectionId = (window.document.getElementById('move-field') as HTMLSelectElement | null)?.value ?? '';
          if (deviceId && sectionId) onApply(moveDeviceToField(document, deviceId, sectionId));
        }}>העברה</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => {
          const deviceId = (window.document.getElementById('move-device') as HTMLSelectElement | null)?.value ?? '';
          const device = board.devices.find((item) => item.id === deviceId);
          if (device) onApply(setDeviceLocked(document, device.id, !device.placementLocked));
        }}>נעילה או שחרור</Button>
      </div>
      <div className="flex flex-wrap items-end gap-1">
        <label>תבנית שדות<input className="w-32 rounded border border-[var(--pf-border)] px-1" value={templateName} onChange={(event) => setTemplateName(event.target.value)} /></label>
        <Button type="button" size="sm" variant="secondary" onClick={saveTemplate}>שמירה בדפדפן ו־JSON</Button>
        <label className="cursor-pointer rounded border border-[var(--pf-border)] px-2 py-1">טעינת JSON
          <input type="file" accept="application/json" className="sr-only" onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            void file.text().then((text) => {
              const templates = parseFieldTemplates(text);
              if (templates.length === 0 || typeof window === 'undefined') return;
              window.localStorage.setItem(FIELD_TEMPLATE_KEY, JSON.stringify(templates));
            });
          }} />
        </label>
      </div>
    </div>
  );
}
