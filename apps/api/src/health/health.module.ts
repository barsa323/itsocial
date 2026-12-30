import { Module } from '@nestjs/common';
import type { S3Client } from '@aws-sdk/client-s3';
import type { ServerEnv } from '@itp/config';
import type { PrismaClient } from '@itp/db';
import type { Redis } from 'ioredis';
import { PRISMA, REDIS, S3, SERVER_ENV } from '../infra/infra.module';
import { HealthController } from './health.controller';
import { createHealthIndicators, HEALTH_INDICATORS } from './health.indicators';
import { HealthService } from './health.service';

@Module({
  controllers: [HealthController],
  providers: [
    HealthService,
    {
      provide: HEALTH_INDICATORS,
      inject: [SERVER_ENV, PRISMA, REDIS, S3],
      useFactory: (env: ServerEnv, prisma: PrismaClient, redis: Redis, s3: S3Client) =>
        createHealthIndicators({ env, prisma, redis, s3 }),
    },
  ],
})
export class HealthModule {}
