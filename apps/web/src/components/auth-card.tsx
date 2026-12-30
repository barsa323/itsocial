import { Card, CardContent, CardHeader } from '@itp/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { getAppName } from '@/lib/server-env';
import { getTheme } from '@/lib/session';
import { ThemeSwitch } from './theme-switch';

/** Centred card for the sign-in, sign-up and email-link pages. */
export async function AuthCard({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const theme = await getTheme();
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-4 py-10">
      <div className="fixed right-4 top-4">
        <ThemeSwitch initial={theme} />
      </div>
      <Link href="/" className="text-center text-lg font-semibold tracking-tight text-fg">
        {getAppName()}
      </Link>
      <Card>
        <CardHeader>
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">{children}</CardContent>
      </Card>
      {footer ? <div className="text-center text-sm text-muted">{footer}</div> : null}
    </div>
  );
}
