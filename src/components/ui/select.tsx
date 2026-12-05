'use client';

import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import * as React from 'react';
import { useLocaleDir } from '@/shared/i18n/direction';
import { pressableClassName } from '@/components/ui/pressable';
import { cn } from '@/shared/ui/cn';

export function Select({
  dir,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Root>) {
  const localeDir = useLocaleDir();
  return <SelectPrimitive.Root dir={dir ?? localeDir} data-pf-primitive="select" {...props} />;
}

export const SelectGroup = SelectPrimitive.Group;
export const SelectValue = SelectPrimitive.Value;

export const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(function SelectTrigger({ className, children, ...props }, ref) {
  return (
    <SelectPrimitive.Trigger
      ref={ref}
      className={cn(
        'flex h-11 min-h-11 w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm',
        pressableClassName,
        'border-[var(--pf-border-strong)] bg-[var(--pf-bg-surface)] text-start',
        'data-[placeholder]:text-[var(--pf-text-muted)]',
        'hover:bg-[var(--pf-action-secondary-hover)] active:bg-[var(--pf-action-secondary-active)]',
        'focus:border-[var(--pf-border-focus)] focus:outline-2 focus:outline-[var(--pf-focus-ring)]',
        'disabled:cursor-not-allowed disabled:bg-[var(--pf-bg-muted)] disabled:text-[var(--pf-text-disabled)]',
        'aria-[invalid=true]:border-[var(--pf-action-danger)]',
        className,
      )}
      {...props}
      data-pf-primitive="input"
      data-pf-slot="control"
      data-size="md"
    >
      <span className="min-w-0 truncate">{children}</span>
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="size-4 shrink-0 text-[var(--pf-text-muted)]" aria-hidden />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
});

type SelectContentProps = React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content> & {
  /**
   * When true (default), the open list is as wide as its trigger.
   * When false, the list grows up to 22rem or the screen, and items wrap.
   * Other menus keep the default so they stay attached to their trigger.
   */
  matchTriggerWidth?: boolean;
};

export const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  SelectContentProps
>(function SelectContent(
  { className, children, position = 'popper', dir, matchTriggerWidth = true, ...props },
  ref,
) {
  const localeDir = useLocaleDir();
  const widthClass = matchTriggerWidth
    ? 'w-[min(var(--radix-select-trigger-width),calc(100vw-1rem))] min-w-[min(var(--radix-select-trigger-width),calc(100vw-1rem))] max-w-[calc(100vw-1rem)]'
    : 'w-[min(22rem,calc(100vw-1rem))] min-w-[min(22rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)]';
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={ref}
        position={position}
        sideOffset={4}
        collisionPadding={8}
        dir={dir ?? localeDir}
        className={cn(
          'relative z-popover max-h-[min(18rem,calc(100dvh-1rem))] overflow-x-hidden overflow-y-auto rounded-md',
          widthClass,
          'border border-[var(--pf-border-default)] bg-[var(--pf-bg-elevated)] shadow-[var(--pf-shadow-md)] text-start',
          className,
        )}
        {...props}
        data-pf-primitive="select"
      >
        <SelectPrimitive.Viewport className="p-1">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
});

export const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(function SelectItem({ className, children, ...props }, ref) {
  return (
    <SelectPrimitive.Item
      ref={ref}
      className={cn(
        'relative flex min-h-11 cursor-default select-none items-center rounded-sm py-2 pe-2 ps-8 text-sm outline-none',
        'data-[highlighted]:bg-[var(--pf-action-subtle-hover)]',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        className,
      )}
      {...props}
      data-pf-slot="control"
    >
      <span className="absolute start-2 flex size-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="size-4 text-[var(--pf-text-brand)]" aria-hidden />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
});

export function SelectLabel({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      className={cn('px-2 py-1.5 text-xs font-medium text-[var(--pf-text-muted)]', className)}
      {...props}
    />
  );
}

export function SelectSeparator({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      className={cn('-mx-1 my-1 h-px bg-[var(--pf-border-default)]', className)}
      {...props}
    />
  );
}
