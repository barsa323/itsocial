import { HeadBucketCommand, type S3Client } from '@aws-sdk/client-s3';
import type { ServerEnv } from '@itp/config';
import type { PrismaClient } from '@itp/db';
import { pingClamd } from '@itp/scanner';
import type { DependencyName } from '@itp/types';
import type { Redis } from 'ioredis';

export const HEALTH_INDICATORS = Symbol('HEALTH_INDICATORS');

/** One dependency check. `check` resolves when the dependency works and rejects otherwise. */
export interface HealthIndicator {
  name: DependencyName;
  check(): Promise<void>;
}

export function createHealthIndicators(deps: {
  env: ServerEnv;
  prisma: PrismaClient;
  redis: Redis;
  s3: S3Client;
}): HealthIndicator[] {
  const { env, prisma, redis, s3 } = deps;
  return [
    {
      name: 'postgres',
      check: async () => {
        await prisma.$queryRaw`SELECT 1`;
      },
    },
    {
      name: 'redis',
      check: async () => {
        if (redis.status === 'wait' || redis.status === 'end') await redis.connect();
        if (redis.status !== 'ready') throw new Error(`not connected (status: ${redis.status})`);
        const reply = await redis.ping();
        if (reply !== 'PONG') throw new Error(`unexpected reply ${reply}`);
      },
    },
    {
      name: 'storage',
      check: async () => {
        for (const bucket of [env.S3_BUCKET_QUARANTINE, env.S3_BUCKET_PUBLIC]) {
          try {
            await s3.send(new HeadBucketCommand({ Bucket: bucket }));
          } catch (error) {
            // HEAD responses have no body, so the SDK error name is often just "UnknownError".
            const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
              ?.httpStatusCode;
            throw new Error(
              `bucket ${bucket}: ${status ? `HTTP ${status}` : (error as Error).message}`,
              { cause: error },
            );
          }
        }
      },
    },
    {
      name: 'clamav',
      check: () => pingClamd({ host: env.CLAMAV_HOST, port: env.CLAMAV_PORT }),
    },
  ];
}
