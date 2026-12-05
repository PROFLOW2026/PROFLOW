'use client';

import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { cn } from '@/shared/ui/cn';

export function CollapsibleSection({
  id,
  title,
  summary,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  keepMounted = false,
  collapsedActions,
  onBeforeToggle,
  children,
  className,
}: {
  id?: string;
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  /** Controlled open state. When set, `defaultOpen` is ignored. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Keep children in the DOM when collapsed (preserves form state). */
  keepMounted?: boolean;
  /** Actions shown in the header row while collapsed (e.g. save when dirty). */
  collapsedActions?: ReactNode;
  /** Return false to keep the current open state (e.g. unsaved guard). */
  onBeforeToggle?: (nextOpen: boolean) => boolean;
  children: ReactNode;
  className?: string;
}) {
  const isControlled = openProp !== undefined;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const open = isControlled ? openProp : uncontrolledOpen;
  const panelId = useId();

  function setOpen(next: boolean) {
    if (onBeforeToggle && onBeforeToggle(next) === false) return;
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }

  const body = (
    <div
      id={panelId}
      className={cn(
        'border-t border-[var(--pf-border-default)] px-4 py-4',
        !open && keepMounted && 'hidden',
      )}
      aria-hidden={!open}
    >
      {children}
    </div>
  );

  return (
    <section
      id={id}
      className={cn('min-w-0 max-w-full rounded-lg border border-[var(--pf-border-default)]', className)}
      data-pf-primitive="collapsible"
    >
      <div className="flex min-w-0 max-w-full items-stretch">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center justify-between gap-3 px-4 py-3 text-start"
          aria-expanded={open}
          aria-controls={panelId}
          data-pf-slot="control"
          onClick={() => setOpen(!open)}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              className="break-words text-sm font-medium text-[var(--pf-text-primary)]"
              data-pf-block="title"
            >
              {title}
            </span>
            {!open && summary ? (
              <span className="truncate text-xs text-[var(--pf-text-secondary)]">{summary}</span>
            ) : null}
          </span>
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-[var(--pf-text-secondary)] transition-transform',
              open && 'rotate-180',
            )}
            aria-hidden
          />
        </button>
        {!open && collapsedActions ? (
          <div
            className="flex shrink-0 items-center gap-2 pe-3"
            data-pf-block="actions"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {collapsedActions}
          </div>
        ) : null}
      </div>
      {keepMounted ? body : open ? body : null}
    </section>
  );
}
