'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { CollapsibleSection } from '@/components/ui/collapsible-section';
import { ContextualInfo } from '@/components/ui/contextual-info';
import { cn } from '@/shared/ui/cn';
import {
  TAKEOFF_HELP_SECTION_FIELDS,
  TAKEOFF_HELP_TOPICS,
  type TakeoffHelpTopic,
} from './takeoff-help-topics';

function HelpField({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="min-w-0 max-w-full space-y-1">
      <p className="text-xs font-semibold text-[var(--pf-text-primary)]">{label}</p>
      <p className="whitespace-pre-wrap break-words text-sm text-[var(--pf-text-secondary)]">{value}</p>
    </div>
  );
}

export function TakeoffHelpButton({
  topic,
  className,
  size = 'default',
  footer,
}: {
  topic: TakeoffHelpTopic;
  className?: string;
  size?: 'default' | 'sm';
  footer?: ReactNode;
}) {
  const t = useTranslations('takeoff');
  const title = t(`help.${topic}.title`);
  const sections = TAKEOFF_HELP_TOPICS[topic];

  return (
    <ContextualInfo
      dialogTitle={title}
      triggerLabel={t('help.openLabel', { subject: title })}
      className={className}
      size={size}
      testId={`takeoff-help-${topic}`}
      contentClassName="z-[80] sm:max-w-lg"
      content={
        <div
          className={cn('flex min-w-0 max-w-full flex-col gap-3 overflow-x-hidden')}
          data-testid={`takeoff-help-panel-${topic}`}
        >
          {sections.map((sectionId, index) => (
            <CollapsibleSection
              key={sectionId}
              title={t(`help.${topic}.sections.${sectionId}.title`)}
              defaultOpen={index === 0}
            >
              <div className="flex min-w-0 max-w-full flex-col gap-3 overflow-x-hidden">
                {TAKEOFF_HELP_SECTION_FIELDS.map((field) => (
                  <HelpField
                    key={field}
                    label={t(`help.labels.${field}`)}
                    value={t(`help.${topic}.sections.${sectionId}.${field}`)}
                  />
                ))}
              </div>
            </CollapsibleSection>
          ))}
          {footer}
        </div>
      }
    />
  );
}
