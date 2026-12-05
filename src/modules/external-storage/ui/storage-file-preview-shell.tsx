'use client';

import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { cn } from '@/shared/ui/cn';

function lockBodyScroll(): () => void {
  const body = document.body;
  const scrollY = window.scrollY;
  const previous = {
    overflow: body.style.overflow,
    position: body.style.position,
    top: body.style.top,
    width: body.style.width,
    touchAction: body.style.touchAction,
  };

  body.style.overflow = 'hidden';
  body.style.position = 'fixed';
  body.style.top = `-${scrollY}px`;
  body.style.width = '100%';
  // Do not set body touch-action: none — it breaks nested one-finger pan/scroll inside
  // the PDF viewer on iOS Safari. Overflow + position fixed already lock background scroll.

  return () => {
    body.style.overflow = previous.overflow;
    body.style.position = previous.position;
    body.style.top = previous.top;
    body.style.width = previous.width;
    body.style.touchAction = previous.touchAction;
    window.scrollTo(0, scrollY);
  };
}

export function StorageFilePreviewShell({
  open,
  onClose,
  closeLabel,
  title,
  headerLeading,
  headerActions,
  children,
}: {
  open: boolean;
  onClose: () => void;
  closeLabel: string;
  title: string;
  headerLeading?: ReactNode;
  headerActions?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const unlockBodyScroll = lockBodyScroll();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      unlockBodyScroll();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      data-pf-region="field"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={cn(
        'fixed z-[70] flex flex-col bg-[var(--pf-bg-elevated)] text-[var(--pf-text-primary)]',
        'inset-0 h-dvh max-h-dvh w-full max-w-full',
        'md:inset-auto md:left-1/2 md:top-1/2 md:h-[92vh] md:w-[92vw] md:max-h-[92vh] md:max-w-[92vw] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-lg md:border md:border-[var(--pf-border-default)] md:shadow-[var(--pf-shadow-lg)]',
      )}
    >
      <header
        data-pf-block="actions"
        className="flex min-w-0 shrink-0 items-center gap-2 overflow-x-hidden border-b border-[var(--pf-border-default)] px-2 py-2 md:px-3"
      >
        <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label={closeLabel}>
          <X className="size-5" aria-hidden />
        </Button>
        {headerLeading ? <div className="shrink-0">{headerLeading}</div> : null}
        <p
          className="min-w-0 flex-1 truncate text-sm font-medium md:text-base"
          dir="ltr"
          style={{ unicodeBidi: 'isolate' }}
        >
          {title}
        </p>
        {headerActions ? <div className="flex shrink-0 items-center gap-1">{headerActions}</div> : null}
      </header>
      <div
        data-pf-engine-island="classic"
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
