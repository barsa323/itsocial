'use client';

import { type CurrentUser, SKILLS_MAX } from '@itp/types';
import { Button, Field, Input, Textarea } from '@itp/ui';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { FormMessage } from '@/components/form-message';
import { useSession } from '@/components/session-provider';
import { useErrorMessage } from '@/components/use-error-message';
import { apiFetch } from '@/lib/api-client';

/** Splits "React, Go , TypeScript" into a clean list. The API removes duplicates too. */
function parseSkills(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, SKILLS_MAX);
}

export function ProfileForm({ user }: { user: CurrentUser }) {
  const t = useTranslations();
  const toMessage = useErrorMessage();
  const { setUser } = useSession();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const profile = user.profile;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const github = String(data.get('githubUrl')).trim();
    setBusy(true);
    setMessage(null);
    try {
      const updated = await apiFetch<CurrentUser>('/me', {
        method: 'PATCH',
        body: {
          displayName: String(data.get('displayName')).trim(),
          bio: String(data.get('bio')),
          skills: parseSkills(String(data.get('skills'))),
          githubUrl: github === '' ? null : github,
        },
      });
      setUser(updated);
      setMessage({ kind: 'success', text: t('form.saved') });
    } catch (error) {
      setMessage({ kind: 'error', text: toMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-4">
      <Field label={t('settings.displayName')} htmlFor="displayName">
        <Input
          id="displayName"
          name="displayName"
          required
          maxLength={80}
          defaultValue={profile?.displayName ?? user.username}
        />
      </Field>
      <Field label={t('settings.bio')} htmlFor="bio">
        <Textarea id="bio" name="bio" maxLength={1000} defaultValue={profile?.bio ?? ''} />
      </Field>
      <Field label={t('settings.skills')} htmlFor="skills" hint={t('settings.skillsHint')}>
        <Input
          id="skills"
          name="skills"
          aria-describedby="skills-hint"
          defaultValue={profile?.skills.join(', ') ?? ''}
        />
      </Field>
      <Field label={t('settings.githubUrl')} htmlFor="githubUrl" hint={t('settings.githubHint')}>
        <Input
          id="githubUrl"
          name="githubUrl"
          type="url"
          inputMode="url"
          aria-describedby="githubUrl-hint"
          pattern="https://github\.com/[A-Za-z0-9][A-Za-z0-9\-]{0,38}/?"
          defaultValue={profile?.githubUrl ?? ''}
        />
      </Field>
      {message ? <FormMessage kind={message.kind}>{message.text}</FormMessage> : null}
      <div>
        <Button type="submit" disabled={busy || !user.emailVerified}>
          {busy ? t('form.submitting') : t('settings.save')}
        </Button>
      </div>
    </form>
  );
}
