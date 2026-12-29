import { getTranslations } from 'next-intl/server';
import { MainAppSection } from '@/components/patterns/main-app';
import { MoneyText } from '@/components/patterns/money-text';
import { withOrgContext } from '@/shared/auth/session';
import { fromNumericString, money } from '@/shared/money';
import { loadProjectYearSlices } from '../application/load-project-year-slices';
import {
  listAllocationRevisionLines,
  listAllocationRevisionsForMonth,
} from '../data/allocation-revisions.repository';
import { todayInTimeZone } from '@/shared/dates';

export async function ProjectYearSlicesSection({ projectId }: { readonly projectId: string }) {
  const t = await getTranslations('financial');
  const { slices, original, corrected, currency } = await withOrgContext(async (context) => {
    const today = todayInTimeZone(context.organization.timezone);
    const revisions = await listAllocationRevisionsForMonth(
      context.db,
      context.organizationId,
      today.slice(0, 7),
      context.organization.baseCurrency,
    );
    const originalRevision = [...revisions].sort((a, b) => a.revisionNumber - b.revisionNumber)[0];
    const latestRevision = revisions[0];
    return {
      slices: await loadProjectYearSlices(context, projectId),
      original: originalRevision
        ? {
            revision: originalRevision,
            lines: await listAllocationRevisionLines(
              context.db,
              context.organizationId,
              originalRevision.id,
            ),
          }
        : null,
      corrected:
        latestRevision && originalRevision && latestRevision.id !== originalRevision.id
          ? {
              revision: latestRevision,
              lines: await listAllocationRevisionLines(
                context.db,
                context.organizationId,
                latestRevision.id,
              ),
            }
          : null,
      currency: context.organization.baseCurrency,
    };
  });
  if (slices.length === 0 && !original) return null;
  const originalLine = original?.lines.find((line) => line.projectId === projectId);
  const correctedLine = corrected?.lines.find((line) => line.projectId === projectId);
  return (
    <MainAppSection title={t('yearSlices.title')} className="min-w-0">
      <p className="text-xs text-[var(--pf-text-muted)]">{t('yearSlices.hint')}</p>
      <ul className="mt-2 flex min-w-0 flex-col gap-1 text-sm">
        {slices.map((slice) => (
          <li key={slice.year} className="flex min-w-0 justify-between gap-2">
            <span>{slice.year}</span>
            <MoneyText value={slice.recognizedExpenseNet} />
          </li>
        ))}
      </ul>
      {original ? (
        <div className="mt-3 flex min-w-0 flex-col gap-1 text-sm">
          <p className="text-[var(--pf-text-secondary)]">{t('yearSlices.frozenOriginal')}</p>
          {originalLine ? (
            <p>
              <MoneyText
                value={fromNumericString(originalLine.allocatedAmount, currency) ?? money(originalLine.allocatedAmount, currency)}
              />
            </p>
          ) : null}
          {corrected ? (
            <>
              <p className="text-[var(--pf-text-secondary)]">{t('yearSlices.correctedAfterEdit')}</p>
              {correctedLine ? (
                <p>
                  <MoneyText
                    value={
                      fromNumericString(correctedLine.allocatedAmount, currency) ??
                      money(correctedLine.allocatedAmount, currency)
                    }
                  />
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </MainAppSection>
  );
}
