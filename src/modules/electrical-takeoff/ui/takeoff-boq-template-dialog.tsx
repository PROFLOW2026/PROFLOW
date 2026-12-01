'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Plus } from 'lucide-react';

import type { TakeoffBoqTemplateDraft, TakeoffBoqTemplateSummary } from '../domain/contracts';
import {
  CLOSED_BOQ_FORMULA_KINDS,
  type BoqTemplateChapter,
  type BoqTemplateDocument,
  type BoqTemplateItem,
  parseBoqTemplateChapters,
} from '../domain/boq-template';
import { useTakeoffApi } from './api-provider';
import { TakeoffHelpButton } from './takeoff-help';

function emptyDocument(): BoqTemplateDocument {
  return {
    chapters: [
      {
        id: 'ch-1',
        title: 'פרק 1',
        sortOrder: 1,
        items: [],
      },
    ],
  };
}

export function TakeoffBoqTemplateDialog({
  open,
  officeId,
  onClose,
}: {
  open: boolean;
  officeId?: string | null;
  onClose: () => void;
}) {
  if (!open) return null;
  return <TakeoffBoqTemplateDialogBody officeId={officeId} onClose={onClose} />;
}

function TakeoffBoqTemplateDialogBody({
  officeId,
  onClose,
}: {
  officeId?: string | null;
  onClose: () => void;
}) {
  const t = useTranslations('takeoff');
  const api = useTakeoffApi();
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState<string | undefined>();
  const [doc, setDoc] = useState<BoqTemplateDocument>(emptyDocument);
  const [summaries, setSummaries] = useState<TakeoffBoqTemplateSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api.listBoqTemplates().then((rows) => {
      if (cancelled) return;
      setSummaries(rows);
      const match =
        (officeId ? rows.find((r) => r.officeId === officeId) : null) ?? rows.find((r) => r.officeId === null) ?? rows[0];
      if (match) {
        setTemplateId(match.id);
        setName(match.name);
        try {
          setDoc(parseBoqTemplateChapters(match.chaptersJson ?? { chapters: [] }));
        } catch {
          setDoc(emptyDocument());
        }
      } else {
        setTemplateId(undefined);
        setName(t('boqTemplate.defaultName'));
        setDoc(emptyDocument());
      }
    });
    return () => {
      cancelled = true;
    };
  }, [api, officeId, t]);

  const updateChapter = (chapterId: string, patch: Partial<BoqTemplateChapter>) => {
    setDoc({
      chapters: doc.chapters.map((ch) => (ch.id === chapterId ? { ...ch, ...patch } : ch)),
    });
  };

  const addItem = (chapterId: string) => {
    const item: BoqTemplateItem = {
      id: `item-${Date.now()}`,
      itemNumber: '',
      description: t('boqTemplate.newItem'),
      unit: "יח'",
      sortOrder: 1,
      quantitySource: 'measured',
      mapping: { mode: '1:1', typeKey: 'light.recessed' },
    };
    updateChapter(chapterId, {
      items: [...(doc.chapters.find((c) => c.id === chapterId)?.items ?? []), item],
    });
  };

  const updateItem = (chapterId: string, itemId: string, patch: Partial<BoqTemplateItem>) => {
    const chapter = doc.chapters.find((c) => c.id === chapterId);
    if (!chapter) return;
    updateChapter(chapterId, {
      items: chapter.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
    });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      parseBoqTemplateChapters({ chapters: doc.chapters });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('boqTemplate.invalid'));
      setSaving(false);
      return;
    }
    const payload: TakeoffBoqTemplateDraft = {
      id: templateId,
      name: name.trim() || t('boqTemplate.defaultName'),
      officeId: officeId ?? null,
      chaptersJson: { chapters: doc.chapters },
    };
    try {
      const saved = await api.saveBoqTemplate(payload);
      setTemplateId(saved.id);
      setSummaries((prev) => {
        const next = prev.filter((p) => p.id !== saved.id);
        return [saved, ...next];
      });
      onClose();
    } catch {
      setError(t('boqTemplate.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-2 sm:items-center" role="dialog" aria-modal>
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-4">
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">{t('boqTemplate.title')}</h2>
            <p className="mt-1 text-xs text-[var(--pf-text-muted)]">{t('boqTemplate.hint')}</p>
          </div>
          <TakeoffHelpButton topic="template" />
        </div>
        {summaries.length > 0 ? (
          <p className="mt-1 text-xs text-[var(--pf-text-muted)]">
            {t('boqTemplate.versionCount', { count: summaries.length })}
          </p>
        ) : null}
        <label className="mt-3 text-xs font-medium">{t('boqTemplate.name')}</label>
        <input
          className="min-h-11 w-full max-w-full rounded-md border border-[var(--pf-border-default)] px-3 text-sm"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <p className="mt-2 text-xs text-[var(--pf-text-muted)]">{t('boqTemplate.formulaList')}</p>
        <ul className="mt-1 max-h-[50dvh] min-w-0 space-y-3 overflow-y-auto overflow-x-hidden">
          {doc.chapters.map((chapter) => (
            <li key={chapter.id} className="min-w-0 rounded-md border border-[var(--pf-border-default)] p-2">
              <input
                className="min-h-11 w-full max-w-full rounded-md border px-2 text-sm font-semibold"
                value={chapter.title}
                onChange={(e) => updateChapter(chapter.id, { title: e.target.value })}
              />
              <ul className="mt-2 space-y-2">
                {chapter.items.map((item) => (
                  <li key={item.id} className="space-y-1 rounded border border-dashed p-2 text-xs">
                    <TemplateTextRow
                      label={t('boqTemplate.itemNumber')}
                      value={item.itemNumber}
                      onChange={(v) => updateItem(chapter.id, item.id, { itemNumber: v })}
                    />
                    <TemplateTextRow
                      label={t('boqTemplate.description')}
                      value={item.description}
                      onChange={(v) => updateItem(chapter.id, item.id, { description: v })}
                    />
                    <TemplateTextRow
                      label={t('boqTemplate.unit')}
                      value={item.unit}
                      onChange={(v) => updateItem(chapter.id, item.id, { unit: v })}
                    />
                    <TemplateTextRow
                      label={t('boqTemplate.typeKey')}
                      value={item.mapping.mode === 'N:1' ? item.mapping.typeKeys.join(', ') : item.mapping.typeKey}
                      onChange={(v) => {
                        const keys = v.split(',').map((s) => s.trim()).filter(Boolean);
                        if (keys.length >= 2) {
                          updateItem(chapter.id, item.id, { mapping: { mode: 'N:1', typeKeys: keys } });
                        } else if (keys[0]) {
                          updateItem(chapter.id, item.id, { mapping: { mode: '1:1', typeKey: keys[0] } });
                        }
                      }}
                    />
                    <label className="block text-[var(--pf-text-muted)]">{t('boqTemplate.quantitySource')}</label>
                    <select
                      className="min-h-11 w-full max-w-full rounded-md border px-2 text-sm"
                      value={item.quantitySource}
                      onChange={(e) =>
                        updateItem(chapter.id, item.id, {
                          quantitySource: e.target.value as BoqTemplateItem['quantitySource'],
                        })
                      }
                    >
                      {(['measured', 'calculated', 'estimated', 'manual'] as const).map((src) => (
                        <option key={src} value={src}>
                          {t(`boqTemplate.quantitySourceOptions.${src}`)}
                        </option>
                      ))}
                    </select>
                    <label className="block text-[var(--pf-text-muted)]">{t('boqTemplate.formula')}</label>
                    <select
                      className="min-h-11 w-full max-w-full rounded-md border px-2 text-sm"
                      value={item.formula?.kind ?? ''}
                      onChange={(e) => {
                        const kind = e.target.value;
                        if (!kind) {
                          updateItem(chapter.id, item.id, { formula: undefined });
                          return;
                        }
                        if (kind === 'waste_percent') {
                          updateItem(chapter.id, item.id, { formula: { kind: 'waste_percent', wastePercent: 5 } });
                        } else if (kind === 'round') {
                          updateItem(chapter.id, item.id, { formula: { kind: 'round', decimals: 2 } });
                        } else if (kind === 'identity') {
                          updateItem(chapter.id, item.id, { formula: { kind: 'identity' } });
                        } else if (kind === 'bundle_ceil') {
                          updateItem(chapter.id, item.id, {
                            formula: { kind: 'bundle_ceil', bundleSize: 10, componentItemIds: [] },
                          });
                        }
                      }}
                    >
                      <option value="">{t('boqTemplate.noFormula')}</option>
                      {CLOSED_BOQ_FORMULA_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {t(`boqTemplate.formulas.${kind}`)}
                        </option>
                      ))}
                    </select>
                    {item.formula?.kind === 'waste_percent' ? (
                      <TemplateTextRow
                        label={t('boqTemplate.wastePercent')}
                        value={String(item.formula.wastePercent)}
                        onChange={(v) => {
                          const wastePercent = Number(v);
                          if (!Number.isFinite(wastePercent)) return;
                          updateItem(chapter.id, item.id, { formula: { kind: 'waste_percent', wastePercent } });
                        }}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
              <Button type="button" variant="secondary" className="mt-2 min-h-11 w-full" onClick={() => addItem(chapter.id)}>
                <Plus className="size-4" />
                {t('boqTemplate.addItem')}
              </Button>
            </li>
          ))}
        </ul>
        {error ? <p className="mt-2 text-xs text-[var(--pf-text-danger)]">{error}</p> : null}
        <div className="mt-4 flex min-w-0 gap-2">
          <Button type="button" variant="secondary" className="min-h-11 flex-1" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button type="button" className="min-h-11 flex-1" disabled={saving} onClick={() => void save()}>
            {t('boqTemplate.save')}
          </Button>
        </div>
      </div>
    </div>
  );
}

function TemplateTextRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className="block text-[var(--pf-text-muted)]">{label}</label>
      <input
        className="min-h-11 w-full max-w-full rounded-md border px-2 text-sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}