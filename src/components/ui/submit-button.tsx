'use client';

import { useFormStatus } from 'react-dom';
import { Button, type ButtonProps } from '@/components/ui/button';
import { useDelayedPending } from '@/components/ui/use-delayed-pending';

/**
 * Submit control for server-action forms (`<form action={…}>`).
 * Disables immediately to prevent a second submit, and shows the shared
 * Button spinner only if the request lasts longer than ~300ms.
 */
export function SubmitButton({ loading, disabled, ...props }: ButtonProps) {
  const { pending } = useFormStatus();
  const busy = Boolean(loading) || pending;
  const showSpinner = useDelayedPending(busy);
  return (
    <Button
      {...props}
      type="submit"
      loading={showSpinner}
      disabled={Boolean(disabled) || busy}
    />
  );
}
