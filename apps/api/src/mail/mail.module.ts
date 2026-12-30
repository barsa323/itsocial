import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import { EMAIL_JOBS, type EmailJob, QUEUE_NAMES } from '@itp/types';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { SERVER_ENV } from '../infra/infra.module';

/** Sends email through the worker. Tests replace it to read the links that would be sent. */
export interface Mailer {
  send(job: EmailJob): Promise<void>;
}

export const MAILER = Symbol('MAILER');

@Injectable()
export class QueueMailer implements Mailer, OnApplicationShutdown {
  private readonly connection: Redis;
  private readonly queue: Queue;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true });
    this.connection.on('error', () => undefined);
    this.queue = new Queue(QUEUE_NAMES.email, { connection: this.connection });
  }

  async send(job: EmailJob): Promise<void> {
    await this.queue.add(EMAIL_JOBS.send, job, {
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}

@Global()
@Module({
  providers: [{ provide: MAILER, useClass: QueueMailer }],
  exports: [MAILER],
})
export class MailModule {}
