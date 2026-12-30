import { cn } from '@itp/ui';
import type { ReactNode } from 'react';

/** An error (announced at once) or a success note under a form. */
export function FormMessage({
  kind,
  children,
}: {
  kind: 'error' | 'success';
  children: ReactNode;
}) {
  return (
    <p
      role={kind === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-md border px-3 py-2 text-sm',
        kind === 'error' ? 'border-danger/50 text-danger' : 'border-accent/50 text-fg',
      )}
    >
      {children}
    </p>
  );
}
