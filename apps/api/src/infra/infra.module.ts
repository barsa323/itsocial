import {
  type DynamicModule,
  Global,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { S3Client } from '@aws-sdk/client-s3';
import type { ServerEnv } from '@itp/config';
import { createPrismaClient, type PrismaClient } from '@itp/db';
import { Redis } from 'ioredis';
import { createStorageClient } from '@itp/storage';

export const SERVER_ENV = Symbol('SERVER_ENV');
export const PRISMA = Symbol('PRISMA');
export const REDIS = Symbol('REDIS');
export const S3 = Symbol('S3');
/**
 * S3 client used only to sign upload and download links for browsers. Signing happens locally,
 * so it never connects; its endpoint is the address browsers use (S3_PUBLIC_ENDPOINT), which in
 * production is the separate download domain.
 */
export const S3_PRESIGNER = Symbol('S3_PRESIGNER');

function createRedis(url: string): Redis {
  const logger = new Logger('Redis');
  let lastLogged = 0;
  // Commands wait for the connection briefly, then fail fast (one retry) when Redis is down.
  const redis = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5000),
  });
  // Without a listener ioredis reports reconnect errors as unhandled. Log at most every 30 s.
  redis.on('error', (error: Error) => {
    const now = Date.now();
    if (now - lastLogged > 30_000) {
      lastLogged = now;
      logger.warn(`Redis connection problem: ${error.message}`);
    }
  });
  return redis;
}

@Injectable()
class InfraShutdown implements OnApplicationShutdown {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(S3) private readonly s3: S3Client,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    this.s3.destroy();
    this.redis.disconnect();
    await this.prisma.$disconnect();
  }
}

/** Shared clients for PostgreSQL, Redis and S3. All of them connect lazily. */
@Global()
@Module({})
export class InfraModule {
  static register(env: ServerEnv): DynamicModule {
    return {
      module: InfraModule,
      providers: [
        { provide: SERVER_ENV, useValue: env },
        { provide: PRISMA, useFactory: () => createPrismaClient(env.DATABASE_URL) },
        { provide: REDIS, useFactory: () => createRedis(env.REDIS_URL) },
        {
          provide: S3,
          useFactory: () =>
            createStorageClient({
              endpoint: env.S3_ENDPOINT,
              region: env.S3_REGION,
              accessKeyId: env.S3_ACCESS_KEY_ID,
              secretAccessKey: env.S3_SECRET_ACCESS_KEY,
              forcePathStyle: env.S3_FORCE_PATH_STYLE,
            }),
        },
        {
          provide: S3_PRESIGNER,
          useFactory: () =>
            createStorageClient({
              endpoint: env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT,
              region: env.S3_REGION,
              accessKeyId: env.S3_ACCESS_KEY_ID,
              secretAccessKey: env.S3_SECRET_ACCESS_KEY,
              forcePathStyle: env.S3_FORCE_PATH_STYLE,
            }),
        },
        InfraShutdown,
      ],
      exports: [SERVER_ENV, PRISMA, REDIS, S3, S3_PRESIGNER],
    };
  }
}
