'use client';

import type { CurrentUser, TwoFactorSetup } from '@itp/types';
import { Button, Card, CardContent, CardHeader, CardTitle, Field, Input } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { toDataURL } from 'qrcode';
import { type FormEvent, useEffect, useState } from 'react';
import { FormMessage } from '@/components/form-message';
import { RequireSession } from '@/components/require-session';
import { useSession } from '@/components/session-provider';
import { useErrorMessage } from '@/components/use-error-message';
import { apiFetch } from '@/lib/api-client';

type Step =
  | { kind: 'idle' }
  | { kind: 'setup'; setup: TwoFactorSetup; qr: string | null }
  | { kind: 'recovery'; codes: string[] };

function Panel({ user }: { user: CurrentUser }) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const { setUser, reload } = useSession();
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const needsTwoFactor = user.roles.some((r) => r === 'moderator' || r === 'platform_admin');

  // The QR code is drawn in the browser from the otpauth link; the secret never leaves the page.
  const setupUrl = step.kind === 'setup' ? step.setup.otpauthUrl : null;
  useEffect(() => {
    if (!setupUrl) return;
    let active = true;
    toDataURL(setupUrl, { margin: 1, width: 200 })
      .then((qr) => active && setStep((s) => (s.kind === 'setup' ? { ...s, qr } : s)))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [setupUrl]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
    } catch (error) {
      setMessage({ kind: 'error', text: toMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  const start = () =>
    run(async () => {
      const setup = await apiFetch<TwoFactorSetup>('/auth/2fa/setup', { method: 'POST', body: {} });
      setStep({ kind: 'setup', setup, qr: null });
    });

  function enable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code')).trim();
    void run(async () => {
      const result = await apiFetch<{ recoveryCodes: string[]; user: CurrentUser }>(
        '/auth/2fa/enable',
        {
          method: 'POST',
          body: { code },
        },
      );
      setStep({ kind: 'recovery', codes: result.recoveryCodes });
      setUser(result.user);
    });
  }

  function disable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code')).trim();
    void run(async () => {
      await apiFetch('/auth/2fa/disable', { method: 'POST', body: { code } });
      await reload();
      setMessage({ kind: 'success', text: t('settings.twoFactorDisabledDone') });
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('auth.twoFactorTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-4">
        {needsTwoFactor && !user.twoFactorEnabled ? (
          <FormMessage kind="error">{t('settings.twoFactorRequiredForRole')}</FormMessage>
        ) : null}

        {step.kind === 'recovery' ? (
          <>
            <FormMessage kind="success">{t('settings.twoFactorEnabledDone')}</FormMessage>
            <h2 className="font-medium">{t('settings.recoveryTitle')}</h2>
            <p className="text-sm text-muted">{t('settings.recoveryHint')}</p>
            <ul data-testid="recovery-codes" className="grid grid-cols-2 gap-2 font-mono text-sm">
              {step.codes.map((code) => (
                <li key={code}>{code}</li>
              ))}
            </ul>
            <Button variant="secondary" onClick={() => setStep({ kind: 'idle' })}>
              {t('settings.recoveryConfirm')}
            </Button>
          </>
        ) : user.twoFactorEnabled ? (
          <>
            <p>{t('settings.twoFactorOn')}</p>
            <form onSubmit={disable} className="flex w-full max-w-sm flex-col gap-3">
              <Field
                label={t('auth.twoFactorCode')}
                htmlFor="disable-code"
                hint={t('settings.twoFactorDisableHint')}
              >
                <Input
                  id="disable-code"
                  name="code"
                  autoComplete="one-time-code"
                  required
                  aria-describedby="disable-code-hint"
                />
              </Field>
              <div>
                <Button type="submit" variant="secondary" disabled={busy}>
                  {t('settings.twoFactorDisable')}
                </Button>
              </div>
            </form>
          </>
        ) : step.kind === 'setup' ? (
          <>
            <p className="text-sm">{t('settings.twoFactorScan')}</p>
            {step.qr ? (
              <img
                src={step.qr}
                alt={t('settings.twoFactorQrAlt')}
                width={200}
                height={200}
                className="rounded bg-white p-1"
              />
            ) : null}
            <p className="text-sm">
              {t('settings.twoFactorSecret')}:{' '}
              <code data-testid="totp-secret" className="break-all rounded bg-bg px-1.5 py-0.5">
                {step.setup.secret}
              </code>
            </p>
            <form onSubmit={enable} className="flex w-full max-w-sm flex-col gap-3">
              <Field label={t('settings.twoFactorCodeLabel')} htmlFor="enable-code">
                <Input
                  id="enable-code"
                  name="code"
                  inputMode="numeric"
                  pattern="\d{6}"
                  autoComplete="one-time-code"
                  required
                />
              </Field>
              <div>
                <Button type="submit" disabled={busy}>
                  {t('settings.twoFactorEnable')}
                </Button>
              </div>
            </form>
          </>
        ) : (
          <>
            <p>{t('settings.twoFactorOff')}</p>
            <Button onClick={() => void start()} disabled={busy}>
              {t('settings.twoFactorStart')}
            </Button>
          </>
        )}
        {message ? <FormMessage kind={message.kind}>{message.text}</FormMessage> : null}
      </CardContent>
    </Card>
  );
}

export function TwoFactorPanel() {
  return <RequireSession>{(user) => <Panel user={user} />}</RequireSession>;
}
