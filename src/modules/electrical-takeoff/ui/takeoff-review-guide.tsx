'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { cadHtmlTextLine } from '@/modules/external-storage/ui/cad/pf-cad-v3/cad-text-bidi';
import type { CatalogType, EffectiveDetection, SheetDto, WorkerLegendEntry } from '../domain/contracts';
import { isUserExcludedFromBoq } from '../domain/counting-policy';
import { canSaveReviewIdentity, hasConfirmableLegendName, reviewPlainKey } from '../domain/review-copy';
import { classifyLegendText, isLegendNoteText } from '../domain/legend-identity';
import { detectionDisplayLabel } from './boq-display';
import { defaultReviewScope, type ReviewGroup, type TypeSuggestion } from './review-guide';
import { symbolIdentityLabel } from './review-guide';
import {
  canSaveReclassifyToLibrary,
  legendConflictOnDetection,
  legendDisplayText,
  librarySaveBlockReason,
} from './takeoff-analysis-view';
import { resolveSaveReviewPlan } from './save-review-action';
import { TakeoffTypePicker, type TakeoffCatalogMutations } from './takeoff-type-picker';
import { TakeoffSymbolGlyph } from './takeoff-symbol-glyph';

export type ReviewDecision = {
  detectionIds: string[];
  confirm: boolean;
  typeKey: string | null;
  saveToLibrary: boolean;
  verifyForFuture?: boolean;
  label?: string;
  legendRowId?: string | null;
  explicitGroupConfirm?: boolean;
};

export type ReviewExcludeRequest = {
  detectionIds: string[];
  explicitGroupConfirm?: boolean;
};

export function TakeoffReviewGuide({
  group,
  focus,
  occurrences,
  sheet,
  catalog,
  suggestions,
  separateOccurrences,
  readOnly,
  saving,
  progress,
  shownId,
  onShowOccurrence,
  onConfirm,
  onExcludeFromBoq,
  onRestoreToBoq,
  canManageLibrary = false,
  externalSession = false,
  canManageCatalog = false,
  catalogMutations,
  onCatalogSaved,
  legendRows = [],
  planSvgMarkup = null,
  feedback = null,
  onRetry,
}: {
  group: ReviewGroup;
  focus: EffectiveDetection;
  occurrences: readonly EffectiveDetection[];
  sheet: SheetDto | null;
  catalog: readonly CatalogType[];
  suggestions: readonly TypeSuggestion[];
  separateOccurrences: number;
  readOnly: boolean;
  saving: boolean;
  progress: { checked: number; total: number };
  shownId: string;
  onShowOccurrence: (detectionId: string) => void;
  onConfirm: (choice: ReviewDecision) => Promise<boolean>;
  onExcludeFromBoq?: (choice: ReviewExcludeRequest) => void;
  onRestoreToBoq?: (choice: ReviewExcludeRequest) => void;
  canManageLibrary?: boolean;
  externalSession?: boolean;
  canManageCatalog?: boolean;
  catalogMutations?: TakeoffCatalogMutations;
  onCatalogSaved?: (type: CatalogType) => void;
  legendRows?: readonly WorkerLegendEntry[];
  planSvgMarkup?: string | null;
  feedback?: { tone: 'success' | 'danger' | 'info' | 'warning'; text: string } | null;
  skippedCount?: number;
  onRetry?: () => void;
}) {
  const t = useTranslations('takeoff');
  const marks = occurrences.length > 0 ? occurrences : [focus];
  const index = Math.max(0, marks.findIndex((item) => item.id === shownId));
  const current = marks[index] ?? focus;
  const conflict = legendConflictOnDetection(current);
  const [form, setForm] = useState({
    key: group.key,
    pick: group.typeKey ?? '',
    scope: defaultReviewScope(group),
    saveLib: false,
    verifyFuture: false,
    rename: '',
    legendPick: current.legendRowIds?.[0] ?? '',
    showType: group.kind === 'missingType' || (!group.typeKey && !hasConfirmableLegendName(current)),
    showRename: false,
    showLegend: false,
    context: false,
    explicitGroup: false,
  });
  if (form.key !== group.key) {
    setForm({
      key: group.key,
      pick: group.typeKey ?? '',
      scope: defaultReviewScope(group),
      saveLib: false,
      verifyFuture: false,
      rename: '',
      legendPick: current.legendRowIds?.[0] ?? '',
      showType: group.kind === 'missingType' || (!group.typeKey && !hasConfirmableLegendName(current)),
      showRename: false,
      showLegend: false,
      context: false,
      explicitGroup: false,
    });
  }
  const pick = form.pick;
  const scope = conflict && !form.explicitGroup ? 'one' : form.scope;
  const saveLib = form.saveLib;
  const identity = symbolIdentityLabel(current);
  const matchedLegend = legendRows.filter((row) => (current.legendRowIds ?? []).includes(row.key));
  const legendTexts = Array.from(
    new Set(matchedLegend.map((row) => legendDisplayText(row).trim()).filter(Boolean)),
  );
  const pickedTypeName = catalog.find((type) => type.key === pick)?.nameHe?.trim();
  const proposedName = cadHtmlTextLine(
    form.rename.trim() ||
      current.userLabel?.trim() ||
      pickedTypeName ||
      current.originalText?.trim() ||
      detectionDisplayLabel(current, catalog, t('detection.unclassified')),
  );
  const libraryBlock = librarySaveBlockReason({
    detection: current,
    typeKey: pick || null,
    canManageLibrary,
    externalSession,
  });
  const libraryAllowed = libraryBlock === null && canSaveReclassifyToLibrary(current, pick || null);
  const canConfirm = canSaveReviewIdentity(pick || null, current, form.rename);
  const excluded = isUserExcludedFromBoq(current);
  const groupPreview = resolveSaveReviewPlan({
    selected: current,
    detections: marks,
    applyToGroup: true,
    candidateIds: group.detectionIds,
    typeKey: pick || null,
    confirm: true,
    saveToLibrary: false,
    explicitGroupConfirm: form.explicitGroup,
  });
  const ids = scope === 'group' ? group.detectionIds : [current.id];
  const planPreview = resolveSaveReviewPlan({
    selected: current,
    detections: marks,
    applyToGroup: scope === 'group',
    candidateIds: ids,
    typeKey: pick || null,
    confirm: true,
    saveToLibrary: false,
    explicitGroupConfirm: form.explicitGroup,
  });
  const scopeCount = planPreview.includedCount;
  const plain = reviewPlainKey(current);
  const matchState = conflict
    ? 'conflict'
    : current.legendUnambiguous && current.originalText
      ? 'unambiguous'
      : matchedLegend.length === 0
        ? 'missing'
        : 'uncertain';

  const submit = (confirm: boolean) => {
    void onConfirm({
      detectionIds: ids,
      confirm,
      typeKey: pick || null,
      saveToLibrary: saveLib && libraryAllowed,
      verifyForFuture: saveLib && libraryAllowed && form.verifyFuture,
      label: form.rename.trim() || undefined,
      legendRowId: form.showLegend ? form.legendPick || null : undefined,
      explicitGroupConfirm: form.explicitGroup,
    });
  };

  return (
    <section
      data-testid="takeoff-review-guide"
      data-focus-id={current.id}
      data-group-ids={group.detectionIds.join(',')}
      className="min-w-0 max-w-full shrink-0 rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-2"
    >
      <p className="text-xs font-medium text-[var(--pf-text-primary)]" data-testid="takeoff-guide-progress">
        {t('guide.progress', progress)}
      </p>

      <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">
        <div className="min-w-0 rounded-md border border-[var(--pf-border-default)] p-2" data-testid="takeoff-guide-plan-pane">
          <p className="mb-1 text-xs font-medium text-[var(--pf-text-secondary)]">{t('guide.planSide')}</p>
          <TakeoffSymbolGlyph
            detection={current}
            sheet={sheet}
            svgMarkup={planSvgMarkup}
            mode={form.context ? 'context' : 'focus'}
            highlight={false}
            className="aspect-square h-auto w-full"
            testId="takeoff-guide-symbol"
          />
          <label className="mt-1 flex min-h-11 items-center gap-2 text-xs">
            <input type="checkbox" checked={form.context} onChange={(event) => setForm((cur) => ({ ...cur, context: event.target.checked }))} />
            {t('guide.showContext')}
          </label>
        </div>
        <div className="min-w-0 rounded-md border border-[var(--pf-border-default)] p-2" data-testid="takeoff-guide-legend-pane">
          <p className="mb-1 text-xs font-medium text-[var(--pf-text-secondary)]">{t('guide.legendSide')}</p>
          {matchedLegend.length === 0 ? (
            <p className="text-xs text-[var(--pf-status-warning-fg)]" data-testid="takeoff-guide-legend-missing">
              {t('guide.legendMissing')}
            </p>
          ) : (
            <>
              <p className="text-[11px] text-[var(--pf-text-muted)]">{t('guide.legendNoSeparateCrop')}</p>
              {legendTexts.map((text) => (
                <p key={text} className="mt-1 break-words text-sm text-[var(--pf-text-primary)]" data-testid="takeoff-guide-legend-text">
                  {text}
                </p>
              ))}
            </>
          )}
          <p className="mt-2 text-xs text-[var(--pf-text-secondary)]">{t('guide.proposedName')}</p>
          <p className="break-words text-sm font-semibold text-[var(--pf-text-primary)]">{proposedName}</p>
          <p className="mt-1 text-xs font-medium text-[var(--pf-status-warning-fg)]" data-testid="takeoff-guide-match">
            {t(`guide.match.${matchState}`)}
          </p>
        </div>
      </div>

      {marks.length > 1 ? (
        <div className="mt-2 flex items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="min-h-11 min-w-11"
            data-testid="takeoff-guide-prev-occurrence"
            disabled={index <= 0}
            onClick={() => {
              const mark = marks[Math.max(0, index - 1)];
              if (mark) onShowOccurrence(mark.id);
            }}
          >
            <ChevronRight className="size-4" />
          </Button>
          <p className="min-w-0 flex-1 text-center text-xs text-[var(--pf-text-secondary)]" data-testid="takeoff-guide-occurrence">
            {t('guide.occurrence', { current: index + 1, total: marks.length })}
          </p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="min-h-11 min-w-11"
            data-testid="takeoff-guide-next-occurrence"
            disabled={index >= marks.length - 1}
            onClick={() => {
              const mark = marks[Math.min(marks.length - 1, index + 1)];
              if (mark) onShowOccurrence(mark.id);
            }}
          >
            <ChevronLeft className="size-4" />
          </Button>
        </div>
      ) : null}

      <div className="mt-2 min-w-0 space-y-1">
        {current.identitySource && current.identitySource !== 'uncertain' ? (
          <p className="text-xs text-[var(--pf-text-secondary)]" data-testid="takeoff-guide-identity">
            {t(
              `detection.identity${current.identitySource === 'legend' ? 'Legend' : current.identitySource === 'library' ? 'Library' : current.identitySource === 'manual' ? 'Manual' : 'Catalog'}`,
            )}
          </p>
        ) : null}
        <p className="text-xs text-[var(--pf-text-secondary)]">{t('guide.occurrences', { count: group.occurrences })}</p>
        {identity ? (
          <p className="break-words text-[11px] text-[var(--pf-text-muted)]">
            {t('guide.technicalOnly', { name: identity.value })}
          </p>
        ) : null}
        <p className="text-xs font-medium text-[var(--pf-status-warning-fg)]" data-testid="takeoff-guide-reason">
          {t(`guide.plain.${plain}`)}
        </p>
        {current.originalText && classifyLegendText(current.originalText) === 'linear' ? (
          <p className="text-xs text-[var(--pf-text-muted)]">{t('guide.plain.looksLikeLinear')}</p>
        ) : null}
        {current.originalText && classifyLegendText(current.originalText) === 'site_work' ? (
          <p className="text-xs text-[var(--pf-text-muted)]">{t('guide.plain.looksLikeSiteWork')}</p>
        ) : null}
        {current.originalText && isLegendNoteText(current.originalText) ? (
          <p className="text-xs text-[var(--pf-text-muted)]">{t('guide.plain.looksLikeNote')}</p>
        ) : null}
      </div>

      {suggestions.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {suggestions.map((suggestion) => {
            const name = catalog.find((type) => type.key === suggestion.typeKey)?.nameHe ?? suggestion.typeKey;
            return (
              <li key={`${suggestion.source}:${suggestion.typeKey}`}>
                <button
                  type="button"
                  className="min-h-11 w-full rounded-md border border-[var(--pf-border-default)] px-2 text-start text-xs hover:bg-[var(--pf-action-subtle-hover)]"
                  disabled={readOnly}
                  onClick={() => setForm((cur) => ({ ...cur, pick: suggestion.typeKey, showType: true }))}
                >
                  {suggestion.source === 'library'
                    ? t('guide.suggestLibrary', { name })
                    : t('guide.suggestSame', { name })}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="mt-2 flex min-w-0 flex-wrap gap-1">
        <Button type="button" size="sm" variant="secondary" className="min-h-11" disabled={readOnly} onClick={() => setForm((cur) => ({ ...cur, showRename: !cur.showRename }))}>
          {t('guide.actionRename')}
        </Button>
        <Button type="button" size="sm" variant="secondary" className="min-h-11" disabled={readOnly} onClick={() => setForm((cur) => ({ ...cur, showType: !cur.showType }))}>
          {t('guide.actionPickType')}
        </Button>
        {onExcludeFromBoq && !form.showType && !excluded ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="min-h-11"
            data-testid="takeoff-guide-exclude"
            disabled={readOnly || saving}
            onClick={() =>
              onExcludeFromBoq({
                detectionIds: ids,
                explicitGroupConfirm: form.explicitGroup,
              })
            }
          >
            {t('catalog.excludeFromBoq')}
          </Button>
        ) : null}
        {legendRows.length > 0 ? (
          <Button type="button" size="sm" variant="secondary" className="min-h-11" disabled={readOnly} onClick={() => setForm((cur) => ({ ...cur, showLegend: !cur.showLegend }))}>
            {t('guide.actionAssignLegend')}
          </Button>
        ) : null}
      </div>

      {form.showRename ? (
        <label className="mt-2 block text-xs">
          {t('guide.renameLabel')}
          <input
            className="mt-1 min-h-11 w-full rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
            value={form.rename}
            data-testid="takeoff-guide-rename"
            onChange={(event) => setForm((cur) => ({ ...cur, rename: event.target.value }))}
          />
        </label>
      ) : null}

      {form.showType && !excluded ? (
        <div className="mt-2">
          <TakeoffTypePicker
            catalog={catalog}
            value={pick}
            disabled={readOnly || saving}
            testId="takeoff-guide-type"
            onChange={(value) => setForm((cur) => ({ ...cur, pick: value }))}
            canManageCatalog={canManageCatalog}
            mutations={catalogMutations}
            onCatalogSaved={onCatalogSaved}
            excludeDisabled={isUserExcludedFromBoq(current)}
            onExcludeFromBoq={
              onExcludeFromBoq
                ? () =>
                    onExcludeFromBoq({
                      detectionIds: ids,
                      explicitGroupConfirm: form.explicitGroup,
                    })
                : undefined
            }
          />
        </div>
      ) : null}

      {form.showLegend ? (
        <label className="mt-2 block text-xs">
          {t('guide.assignLegendLabel')}
          <select
            className="mt-1 min-h-11 w-full rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
            data-testid="takeoff-guide-assign-legend"
            value={form.legendPick}
            onChange={(event) => setForm((cur) => ({ ...cur, legendPick: event.target.value }))}
          >
            <option value="">{t('guide.assignLegendNone')}</option>
            {legendRows.filter((row) => !row.continuation).map((row) => (
              <option key={row.key} value={row.key}>
                {legendDisplayText(row)}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {group.occurrences > 1 ? (
        <fieldset className="mt-2 space-y-1" disabled={readOnly || saving}>
          <legend className="text-xs font-medium text-[var(--pf-text-secondary)]">{t('guide.scopeTitle')}</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="radio"
              name={`takeoff-guide-scope-${group.key}`}
              data-testid="takeoff-guide-scope-one"
              checked={scope === 'one'}
              onChange={() => setForm((cur) => ({ ...cur, scope: 'one' }))}
            />
            {t('guide.scopeOne')}
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="radio"
              name={`takeoff-guide-scope-${group.key}`}
              data-testid="takeoff-guide-scope-group"
              checked={scope === 'group'}
              disabled={conflict && !form.explicitGroup}
              onChange={() => setForm((cur) => ({ ...cur, scope: 'group' }))}
            />
            {t('guide.scopeGroup', { count: group.occurrences })}
          </label>
          {conflict ? (
            <label className="flex min-h-11 items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                data-testid="takeoff-guide-explicit-group"
                checked={form.explicitGroup}
                onChange={(event) =>
                  setForm((cur) => ({
                    ...cur,
                    explicitGroup: event.target.checked,
                    scope: event.target.checked ? 'group' : 'one',
                  }))
                }
              />
              <span>
                {t('detection.explicitGroupConfirm', { count: group.occurrences })}
                <span className="mt-0.5 block text-xs text-[var(--pf-text-muted)]">
                  {t('detection.explicitGroupHint')}
                </span>
              </span>
            </label>
          ) : null}
          <p className="text-xs text-[var(--pf-text-secondary)]" data-testid="takeoff-guide-family-size">
            {t('detection.familySize', { count: group.occurrences })}
          </p>
          <p className="text-xs text-[var(--pf-text-secondary)]" data-testid="takeoff-guide-scope-note">
            {groupPreview.inseparableConflict
              ? t('detection.confirmInseparable', { count: group.occurrences })
              : !pick
                ? t('detection.pickTypeToApplyFamily', { count: group.occurrences })
                : scope === 'one'
                  ? t('guide.appliesOne')
                  : t('detection.eligibleToConfirm', { count: scopeCount })}
          </p>
          {pick && groupPreview.skippedCount > 0 && !groupPreview.inseparableConflict ? (
            <p className="text-xs text-[var(--pf-status-warning-fg)]" data-testid="takeoff-confirm-safe-subset">
              {t('detection.confirmSafeSubset', {
                safe: groupPreview.includedCount,
                blocked: groupPreview.skippedCount,
              })}
            </p>
          ) : null}
          {separateOccurrences > 0 ? (
            <p className="text-xs text-[var(--pf-text-muted)]">{t('guide.othersSeparate', { count: separateOccurrences })}</p>
          ) : null}
        </fieldset>
      ) : (
        <p className="mt-2 text-xs text-[var(--pf-text-secondary)]" data-testid="takeoff-guide-scope-note">
          {t('guide.appliesOne')}
        </p>
      )}

      <label className="mt-1 flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          data-testid="takeoff-guide-save-library"
          checked={saveLib && libraryAllowed}
          disabled={readOnly || saving || !libraryAllowed}
          onChange={(event) =>
            setForm((cur) => ({
              ...cur,
              saveLib: event.target.checked,
              verifyFuture: event.target.checked ? cur.verifyFuture : false,
            }))
          }
        />
        {t('detection.saveToLibrary')}
      </label>
      {saveLib && libraryAllowed ? (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            data-testid="takeoff-guide-verify-future"
            checked={form.verifyFuture}
            disabled={readOnly || saving}
            onChange={(event) => setForm((cur) => ({ ...cur, verifyFuture: event.target.checked }))}
          />
          {t('detection.verifyForFuture')}
        </label>
      ) : null}
      {!libraryAllowed ? (
        <p className="text-xs text-[var(--pf-text-muted)]" data-testid="takeoff-guide-library-block-reason">
          {t(
            libraryBlock === 'noType'
              ? 'detection.libraryNeedsType'
              : libraryBlock === 'noSignature'
                ? 'detection.libraryNeedsSignature'
                : libraryBlock === 'manualMark'
                  ? 'detection.libraryManualMark'
                  : libraryBlock === 'noPermission'
                    ? 'detection.libraryNoPermission'
                    : libraryBlock === 'externalPath'
                      ? 'detection.libraryExternalPath'
                      : 'detection.libraryRequiresLegend',
          )}
        </p>
      ) : (
        <p className="text-xs text-[var(--pf-text-muted)]">{t('detection.libraryMaskHint')}</p>
      )}

      {excluded ? (
        <div className="mt-2 space-y-2">
          <p className="text-sm font-medium text-[var(--pf-text-primary)]" data-testid="takeoff-excluded-status">
            {t('detection.excludedFromBoqTitle')}
          </p>
          <p className="text-xs text-[var(--pf-text-secondary)]">{t('detection.excludedFromBoqHint')}</p>
        </div>
      ) : !canConfirm ? (
        <p className="text-xs text-[var(--pf-status-warning-fg)]">{t('guide.pickOrNameRequired')}</p>
      ) : (
        <p className="text-sm font-medium text-[var(--pf-text-primary)]" data-testid="takeoff-about-to-confirm">
          {scopeCount === 1
            ? t('detection.aboutToConfirmOne', { type: proposedName })
            : t('detection.aboutToConfirmGroup', { count: scopeCount, type: proposedName })}
        </p>
      )}
      {feedback ? (
        <Alert tone={feedback.tone} className="mt-2" data-testid="takeoff-action-feedback">
          <p>{feedback.text}</p>
          {feedback.tone === 'danger' && onRetry ? (
            <Button type="button" size="sm" className="mt-2 min-h-11" onClick={onRetry} disabled={saving}>
              {t('detection.retry')}
            </Button>
          ) : null}
        </Alert>
      ) : null}

      {excluded ? (
        onRestoreToBoq ? (
          <Button
            type="button"
            variant="secondary"
            data-testid="takeoff-undo-exclude"
            className="mt-2 min-h-11 w-full"
            loading={saving}
            disabled={readOnly || saving}
            onClick={() =>
              onRestoreToBoq({
                detectionIds: [current.id],
                explicitGroupConfirm: form.explicitGroup,
              })
            }
          >
            {t('detection.undoExcludeFromBoq')}
          </Button>
        ) : null
      ) : (
        <>
          <Button
            type="button"
            data-testid="takeoff-guide-confirm"
            className="mt-2 min-h-11 w-full"
            loading={saving}
            disabled={readOnly || saving || !canConfirm}
            title={!canConfirm ? t('guide.pickOrNameRequired') : undefined}
            onClick={() => submit(true)}
          >
            <Check className="size-4" />
            {saving ? t('guide.saving') : t('guide.confirmMatch', { count: scopeCount })}
          </Button>
          <Button
            type="button"
            variant="secondary"
            data-testid="takeoff-guide-save-only"
            className="mt-1 min-h-11 w-full"
            loading={saving}
            disabled={readOnly || saving || !canConfirm}
            title={t('detection.applyTypeHint')}
            onClick={() => submit(false)}
          >
            {t('guide.saveWithoutConfirm')}
          </Button>
          <p className="text-xs text-[var(--pf-text-muted)]">{t('detection.applyTypeHint')}</p>
        </>
      )}
    </section>
  );
}
