import type { EmailJob } from '@itp/types';
import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { createEmailProcessor, renderEmail } from './email';

const job: EmailJob = {
  to: 'bat@example.com',
  template: 'verify_email',
  params: { username: 'bat_dev', link: 'http://localhost:3000/verify-email#token=abc' },
};

describe('renderEmail', () => {
  it('fills the Mongolian template with the app name, username and link', () => {
    const email = renderEmail(job, 'Тест платформ');
    expect(email.subject).toBe('Тест платформ: имэйлээ баталгаажуулна уу');
    expect(email.text).toContain('Сайн байна уу, bat_dev.');
    expect(email.text).toContain('http://localhost:3000/verify-email#token=abc');
    expect(email.text).not.toMatch(/\{\w+\}/);
  });

  it('fills the app, version and reason of a version email', () => {
    const email = renderEmail(
      {
        to: 'bat@example.com',
        template: 'version_rejected',
        params: {
          username: 'bat_dev',
          link: 'http://localhost:3000/publish/tool',
          app: 'Хэрэгсэл',
          version: '1.2.0',
          reason: 'Вирус илэрсэн: Eicar-Test-Signature',
        },
      },
      'Платформ',
    );
    expect(email.subject).toBe('Платформ: Хэрэгсэл 1.2.0 татгалзагдлаа');
    expect(email.text).toContain('Шалтгаан: Вирус илэрсэн: Eicar-Test-Signature');
    expect(email.text).toContain('http://localhost:3000/publish/tool');
    expect(email.text).not.toMatch(/\{\w+\}/);
  });

  it('keeps the subject on one line', () => {
    expect(renderEmail(job, 'A\r\nBcc: x@y.z').subject).not.toMatch(/[\r\n]/);
  });

  it('rejects unknown templates', () => {
    expect(() => renderEmail({ ...job, template: 'nope' as EmailJob['template'] }, 'A')).toThrow(
      'Unknown email template',
    );
  });
});

describe('createEmailProcessor', () => {
  it('sends a plain-text message from the configured address', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    await createEmailProcessor(
      { sendMail },
      'no-reply@localhost',
      'App',
    )({ data: job } as Job<EmailJob>);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ from: 'no-reply@localhost', to: 'bat@example.com' }),
    );
    expect(sendMail.mock.calls[0]?.[0]).not.toHaveProperty('html');
  });
});
