import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../infra/infra.module';
import { AppException } from './api-exception.filter';

/**
 * Fixed-window request counter in Redis. Keys expire with their window, so nothing is kept
 * longer than the limit needs (keys built from IP addresses are hashed by the caller).
 */
@Injectable()
export class RateLimiter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async consume(key: string, limit: number, windowSeconds: number): Promise<void> {
    const redisKey = `rl:${key}`;
    const result = await this.redis
      .multi()
      .incr(redisKey)
      .expire(redisKey, windowSeconds, 'NX')
      .ttl(redisKey)
      .exec();
    const count = Number(result?.[0]?.[1] ?? 0);
    if (count > limit) {
      const ttl = Number(result?.[2]?.[1] ?? windowSeconds);
      throw new AppException(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', {
        retryAfterSeconds: Math.max(ttl, 1),
      });
    }
  }
}
