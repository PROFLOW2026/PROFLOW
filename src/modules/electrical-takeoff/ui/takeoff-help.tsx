'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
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

function TakeoffHelpAccordion({
  topic,
  sections,
}: {
  topic: TakeoffHelpTopic;
  sections: readonly string[];
}) {
  const t = useTranslations('takeoff');
  const [openId, setOpenId] = useState<string | null>(null);
  const sectionRefs = useRef(new Map<string, HTMLDivElement>());

  useEffect(() => {
    if (!openId) return;
    sectionRefs.current.get(openId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [openId]);

  return (
    <div className={cn('flex min-w-0 max-w-full flex-col gap-3 overflow-x-hidden')}>
      {sections.map((sectionId) => (
        <div
          key={sectionId}
          className="min-w-0 scroll-mt-2"
          ref={(node) => {
            if (node) sectionRefs.current.set(sectionId, node);
            else sectionRefs.current.delete(sectionId);
          }}
        >
          <CollapsibleSection
            title={t(`help.${topic}.sections.${sectionId}.title`)}
            open={openId === sectionId}
            onOpenChange={(next) => setOpenId(next ? sectionId : null)}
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
        </div>
      ))}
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
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <ContextualInfo
      dialogTitle={title}
      triggerLabel={t('help.openLabel', { subject: title })}
      className={className}
      size={size}
      testId={`takeoff-help-${topic}`}
      contentClassName="z-[80] sm:max-w-lg"
      onOpenChange={setDialogOpen}
      content={
        <div
          className={cn('flex min-w-0 max-w-full flex-col gap-3 overflow-x-hidden')}
          data-testid={`takeoff-help-panel-${topic}`}
        >
          <TakeoffHelpAccordion
            key={dialogOpen ? 'open' : 'closed'}
            topic={topic}
            sections={sections}
          />
          {footer}
        </div>
      }
    />
  );
}
