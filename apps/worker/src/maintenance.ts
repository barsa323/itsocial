import type { PrismaClient } from '@itp/db';
import { pingClamd, type ClamdAddress } from '@itp/scanner';
import type { S3Client } from '@itp/storage';
import { MAINTENANCE_JOBS } from '@itp/types';
import type { Job } from 'bullmq';
import {
  deleteOldNotifications,
  deleteUnreachablePublicCopies,
  type PublicCleanupResult,
} from './cleanup';
import { failStuckScans } from './files';
import { cleanUpImages, failStuckImageScans, type ImageCleanupResult } from './images';

export interface ClamavPingResult {
  clamav: 'ok';
  latencyMs: number;
}

export interface ScanTimeoutResult {
  failedScans: number;
  failedImageScans: number;
}

export interface NotificationRetentionResult {
  deletedNotifications: number;
}

export interface MaintenanceOptions {
  prisma: PrismaClient;
  /** A version still "scanning" after this long becomes scan_failed. */
  scanTimeoutMs: number;
  /** Read notifications older than this many days are deleted. */
  notificationRetentionDays: number;
  s3: S3Client;
  publicBucket: string;
  quarantineBucket: string;
}

type MaintenanceResult =
  | ClamavPingResult
  | ScanTimeoutResult
  | NotificationRetentionResult
  | PublicCleanupResult
  | ImageCleanupResult;

/**
 * Processor for the "maintenance" queue: the ClamAV ping (proves queue → worker → ClamAV), the
 * sweep of scans that never finished, and the daily clean-ups. Unknown job names fail instead of
 * being skipped.
 */
export function createMaintenanceProcessor(clamd: ClamdAddress, options?: MaintenanceOptions) {
  const needs = (name: string): MaintenanceOptions => {
    if (!options) throw new Error(`${name} needs the database and storage`);
    return options;
  };
  return async (job: Pick<Job, 'name'>): Promise<MaintenanceResult> => {
    switch (job.name) {
      case MAINTENANCE_JOBS.clamavPing: {
        const started = performance.now();
        await pingClamd(clamd);
        return { clamav: 'ok', latencyMs: Math.round(performance.now() - started) };
      }
      case MAINTENANCE_JOBS.scanTimeout: {
        const o = needs(job.name);
        return {
          failedScans: await failStuckScans(o.prisma, o.scanTimeoutMs),
          failedImageScans: await failStuckImageScans(o.prisma, o.scanTimeoutMs),
        };
      }
      case MAINTENANCE_JOBS.notificationRetention: {
        const o = needs(job.name);
        return {
          deletedNotifications: await deleteOldNotifications(o.prisma, o.notificationRetentionDays),
        };
      }
      case MAINTENANCE_JOBS.publicCleanup: {
        const o = needs(job.name);
        return deleteUnreachablePublicCopies({
          prisma: o.prisma,
          s3: o.s3,
          publicBucket: o.publicBucket,
        });
      }
      case MAINTENANCE_JOBS.imageCleanup: {
        const o = needs(job.name);
        return cleanUpImages({
          prisma: o.prisma,
          s3: o.s3,
          buckets: { quarantine: o.quarantineBucket, public: o.publicBucket },
        });
      }
      default:
        throw new Error(`Unknown maintenance job: ${job.name}`);
    }
  };
}
