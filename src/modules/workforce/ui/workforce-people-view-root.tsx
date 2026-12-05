import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/shared/ui/cn';

/** DS landmark for main-app workforce (people) screens. */
export function WorkforcePeopleViewRoot({
  children,
  className,
  ...rest
}: {
  readonly children: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('flex min-w-0 flex-col', className)} {...rest} data-pf-region="people">
      {children}
    </div>
  );
}