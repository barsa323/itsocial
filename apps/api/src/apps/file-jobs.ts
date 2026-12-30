import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import {
  FILE_JOBS,
  type ImageJobData,
  type PublishJobData,
  QUEUE_NAMES,
  type RescanJobData,
  type ScanJobData,
} from '@itp/types';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { SERVER_ENV } from '../infra/infra.module';

/** Hands scan, publish and rescan work to the worker. Tests replace it to see what was queued. */
export interface FileJobs {
  scan(data: ScanJobData): Promise<void>;
  publish(data: PublishJobData): Promise<void>;
  rescan(data: RescanJobData): Promise<void>;
  scanImage(data: ImageJobData): Promise<void>;
}

export const FILE_JOBS_QUEUE = Symbol('FILE_JOBS_QUEUE');

@Injectable()
export class QueueFileJobs implements FileJobs, OnApplicationShutdown {
  private readonly connection: Redis;
  private readonly queue: Queue;

  constructor(@Inject(SERVER_ENV) env: ServerEnv) {
    this.connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true });
    this.connection.on('error', () => undefined);
    this.queue = new Queue(QUEUE_NAMES.files, { connection: this.connection });
  }

  async scan(data: ScanJobData): Promise<void> {
    // One job per attempt: the id stops a double click from queueing the same attempt twice.
    // A scan is not retried by the queue: a failed scan becomes scan_failed and the developer
    // decides to retry.
    await this.queue.add(FILE_JOBS.scanVersion, data, {
      jobId: `scan-${data.versionId}-${Date.parse(data.submittedAt)}`,
      attempts: 1,
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
    });
  }

  async publish(data: PublishJobData): Promise<void> {
    // Copying to the public bucket is retried: storage can be briefly unavailable.
    await this.queue.add(FILE_JOBS.publishVersion, data, {
      jobId: `publish-${data.versionId}-${Date.now()}`,
      attempts: 5,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
    });
  }

  async rescan(data: RescanJobData): Promise<void> {
    // A rescan only reports; a failed one is shown as "failed:..." and the moderator asks again.
    await this.queue.add(FILE_JOBS.rescanVersion, data, {
      jobId: `rescan-${data.versionId}-${Date.now()}`,
      attempts: 1,
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
    });
  }
  async scanImage(data: ImageJobData): Promise<void> {
    // Like a version scan, not retried by the queue: a failed scan shows as failed in the editor
    // and the member uploads the picture again.
    await this.queue.add(FILE_JOBS.scanImage, data, {
      jobId: `image-${data.imageId}`,
      attempts: 1,
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
