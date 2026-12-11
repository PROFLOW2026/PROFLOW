'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  IMPORT_PROFILE_KEY,
  SCHEDULE_FIELD_LABELS,
  parseDelimited,
  parseScheduleMatrix,
  suggestHeaderMap,
  type HeaderMap,
  type ImportedScheduleRow,
  type ScheduleField,
} from '../domain/schedule-import';
import { readWorkbookSheets } from '../domain/schedule-workbook';

type SheetRole = 'skip' | 'circuit' | 'control';

interface SheetDraft {
  readonly name: string;
  readonly matrix: string[][];
  readonly role: SheetRole;
  readonly map: HeaderMap;
  readonly headerRow: boolean;
}

const FIELDS = Object.keys(SCHEDULE_FIELD_LABELS) as ScheduleField[];

function loadProfiles(): HeaderMap[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(IMPORT_PROFILE_KEY) ?? '[]') as HeaderMap[];
    return Array.isArray(parsed) ? parsed.filter((item) => item && item.columns) : [];
  } catch {
    return [];
  }
}

function draftFromMatrix(name: string, matrix: string[][]): SheetDraft {
  const map = suggestHeaderMap(matrix[0] ?? []);
  return { name, matrix, role: 'circuit', map, headerRow: Object.keys(map.columns).length > 0 };
}

export function PanelFileImport({
  onRows,
  onCancel,
}: {
  onRows: (rows: readonly ImportedScheduleRow[], warnings: readonly string[]) => void;
  onCancel: () => void;
}) {
  const [sheets, setSheets] = useState<SheetDraft[]>([]);
  const [active, setActive] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<HeaderMap[]>([]);
  const sheet = sheets[active] ?? null;
  const preview = useMemo(() => {
    if (!sheet) return null;
    const body = sheet.headerRow ? sheet.matrix.slice(1) : sheet.matrix;
    return parseScheduleMatrix(body, sheet.map, 'excel', sheet.name);
  }, [sheet]);

  async function onFile(file: File) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) {
      const matrix = parseDelimited(await file.text());
      setSheets([draftFromMatrix(file.name, matrix)]);
      setActive(0);
      setProfiles(loadProfiles());
      setNotice(`${matrix.length} שורות מ־${file.name}`);
      return;
    }
    const loaded = await readWorkbookSheets(await file.arrayBuffer());
    setSheets(loaded.map((item) => draftFromMatrix(item.name, item.matrix)));
    setActive(0);
    setProfiles(loadProfiles());
    setNotice(`${loaded.length} גיליונות מ־${file.name}`);
  }

  function patchSheet(patch: Partial<SheetDraft>) {
    setSheets((current) => current.map((item, index) => (index === active ? { ...item, ...patch } : item)));
  }

  function setColumn(column: number, field: ScheduleField | '') {
    if (!sheet) return;
    const columns = { ...sheet.map.columns };
    for (const [key, value] of Object.entries(columns)) {
      if (value === field) delete columns[Number(key)];
    }
    if (field) columns[column] = field;
    else delete columns[column];
    patchSheet({ map: { ...sheet.map, columns } });
  }

  function confirm() {
    const rows: ImportedScheduleRow[] = [];
    const warnings: string[] = [];
    for (const item of sheets) {
      if (item.role === 'skip') continue;
      const body = item.headerRow ? item.matrix.slice(1) : item.matrix;
      const parsed = parseScheduleMatrix(body, item.map, 'excel', item.name);
      warnings.push(...parsed.warnings);
      for (const row of parsed.rows) {
        rows.push(item.role === 'control' ? { ...row, listKind: 'control' } : row);
      }
    }
    if (rows.length === 0) {
      setNotice('אין שורות לייבוא. סמנו גיליון ומפו עמודות.');
      return;
    }
    onRows(rows, warnings);
  }

  const width = Math.max(1, ...(sheet?.matrix.slice(0, 8).map((row) => row.length) ?? [1]));

  return (
    <section className="flex min-w-0 flex-col gap-2 overflow-x-hidden rounded border border-[var(--pf-border)] p-2" data-testid="schedule-file-import">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">ייבוא XLSX או CSV</h3>
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>סגירה</Button>
      </div>
      <label className="inline-flex min-h-11 cursor-pointer items-center rounded border border-[var(--pf-border)] px-3 text-sm">
        בחירת קובץ
        <input
          type="file"
          accept=".xlsx,.csv,.txt,.tsv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void onFile(file);
          }}
        />
      </label>
      {notice ? <p className="text-xs" role="status">{notice}</p> : null}
      {sheets.length > 1 ? (
        <div className="flex flex-wrap gap-1">
          {sheets.map((item, index) => (
            <Button key={item.name} type="button" size="sm" variant={index === active ? 'primary' : 'secondary'} onClick={() => setActive(index)}>
              {item.name}
            </Button>
          ))}
        </div>
      ) : null}
      {sheet ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-1">תפקיד
              <select className="rounded border border-[var(--pf-border)] px-1 py-1" value={sheet.role} onChange={(event) => patchSheet({ role: event.target.value as SheetRole })}>
                <option value="circuit">רשימת מעגלים</option>
                <option value="control">רשימת פיקוד</option>
                <option value="skip">דילוג על הגיליון</option>
              </select>
            </label>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={sheet.headerRow} onChange={(event) => patchSheet({ headerRow: event.target.checked })} />השורה הראשונה היא כותרת</label>
            {profiles.length > 0 ? (
              <select className="rounded border border-[var(--pf-border)] px-1 py-1 text-xs" value="" onChange={(event) => {
                const found = profiles.find((item) => item.name === event.target.value);
                if (found) patchSheet({ map: { name: found.name, columns: { ...found.columns } } });
              }}>
                <option value="">פרופיל שמור</option>
                {profiles.map((item) => <option key={item.name} value={item.name}>{item.name}</option>)}
              </select>
            ) : null}
            <Button type="button" size="sm" variant="ghost" onClick={() => {
              const name = window.prompt('שם הפרופיל');
              if (!name?.trim() || !sheet) return;
              const next = [...loadProfiles().filter((item) => item.name !== name.trim()), { name: name.trim(), columns: sheet.map.columns }];
              window.localStorage.setItem(IMPORT_PROFILE_KEY, JSON.stringify(next));
              setProfiles(next);
              setNotice('המיפוי נשמר בדפדפן');
            }}>שמירת מיפוי</Button>
          </div>
          <div className="max-h-72 overflow-auto rounded border border-[var(--pf-border)]">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  {Array.from({ length: width }, (_, column) => (
                    <th key={column} className="border-b border-[var(--pf-border)] p-1">
                      <select aria-label={`עמודה ${column + 1}`} className="w-full rounded border border-[var(--pf-border)] px-1 py-1" value={sheet.map.columns[column] ?? ''} onChange={(event) => setColumn(column, event.target.value as ScheduleField | '')}>
                        <option value="">דילוג</option>
                        {FIELDS.map((field) => <option key={field} value={field}>{SCHEDULE_FIELD_LABELS[field]}</option>)}
                      </select>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sheet.matrix.slice(0, 12).map((row, index) => (
                  <tr key={index} className={sheet.headerRow && index === 0 ? 'text-[var(--pf-text-secondary)]' : ''}>
                    {Array.from({ length: width }, (_, column) => (
                      <td key={column} className="border-b border-[var(--pf-border)] px-1 py-1">{row[column] ?? ''}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs">תצוגה מקדימה: {preview?.rows.length ?? 0} שורות יזוהו. {(preview?.warnings ?? []).slice(0, 3).join(' · ')}</p>
          <Button type="button" onClick={confirm}>ייבוא אחרי בדיקה</Button>
        </>
      ) : null}
    </section>
  );
}
