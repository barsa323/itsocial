import { format, lookup } from '@itp/i18n';
import { EMAIL_TEMPLATES, type EmailJob } from '@itp/types';
import type { Job } from 'bullmq';
import type { Transporter } from 'nodemailer';

export interface RenderedEmail {
  subject: string;
  text: string;
}

/**
 * Builds a plain-text email from mn.json. Plain text only: no HTML means no user-supplied
 * markup can end up in a message.
 */
export function renderEmail(job: EmailJob, appName: string): RenderedEmail {
  if (!(EMAIL_TEMPLATES as readonly string[]).includes(job.template)) {
    throw new Error(`Unknown email template: ${job.template}`);
  }
  const subject = lookup(`emails.${job.template}.subject`);
  const body = lookup(`emails.${job.template}.body`);
  if (!subject || !body) throw new Error(`Email template text missing: ${job.template}`);
  const { username, link, app = '', version = '', reason = '' } = job.params;
  const values = { appName, username, link, app, version, reason };
  // Header injection guard: a subject is one line.
  return { subject: format(subject, values).replace(/[\r\n]+/g, ' '), text: format(body, values) };
}

export function createEmailProcessor(
  transport: Pick<Transporter, 'sendMail'>,
  from: string,
  appName: string,
) {
  return async (job: Job<EmailJob>): Promise<void> => {
    const email = renderEmail(job.data, appName);
    await transport.sendMail({ from, to: job.data.to, subject: email.subject, text: email.text });
  };
}
