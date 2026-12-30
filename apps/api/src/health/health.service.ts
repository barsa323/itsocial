import { Inject, Injectable } from '@nestjs/common';
import type { DependencyHealth, DetailedHealth } from '@itp/types';
import { HEALTH_INDICATORS, type HealthIndicator } from './health.indicators';

export const HEALTH_CHECK_TIMEOUT_MS = 2000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

@Injectable()
export class HealthService {
  constructor(@Inject(HEALTH_INDICATORS) private readonly indicators: HealthIndicator[]) {}

  /** Runs every check in parallel. A slow dependency counts as down after the timeout. */
  async check(): Promise<DetailedHealth> {
    const checks = await Promise.all(
      this.indicators.map(async (indicator): Promise<DependencyHealth> => {
        const started = performance.now();
        try {
          await withTimeout(indicator.check(), HEALTH_CHECK_TIMEOUT_MS);
          return {
            name: indicator.name,
            ok: true,
            latencyMs: Math.round(performance.now() - started),
          };
        } catch (error) {
          return {
            name: indicator.name,
            ok: false,
            latencyMs: Math.round(performance.now() - started),
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    );
    return { status: checks.every((c) => c.ok) ? 'ok' : 'error', checks };
  }
}
