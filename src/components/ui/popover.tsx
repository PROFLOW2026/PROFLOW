'use client';

import * as PopoverPrimitive from '@radix-ui/react-popover';
import * as React from 'react';
import { useOverlayCollisionPadding } from '@/components/ui/dropdown-menu';
import { useLocaleDir } from '@/shared/i18n/direction';
import { cn } from '@/shared/ui/cn';

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Trigger>
>(function PopoverTrigger(props, ref) {
  return <PopoverPrimitive.Trigger ref={ref} data-pf-slot="control" {...props} />;
});
export const PopoverAnchor = PopoverPrimitive.Anchor;

export const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(function PopoverContent({ className, align = 'start', sideOffset = 6, dir, ...props }, ref) {
  const localeDir = useLocaleDir();
  const collisionPadding = useOverlayCollisionPadding();
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        dir={dir ?? localeDir}
        className={cn(
          'z-40 max-h-[min(var(--radix-popover-content-available-height,100dvh),100dvh-1.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-[min(20rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] overflow-y-auto overflow-x-clip overscroll-y-contain break-words rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-elevated)] p-4 text-start',
          'shadow-[var(--pf-shadow-md)] outline-none',
          className,
        )}
        {...props}
        data-pf-primitive="popover"
        data-pf-slot="menu"
      />
    </PopoverPrimitive.Portal>
  );
});
