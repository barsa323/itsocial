import 'server-only';
import type { PublicHealth } from '@itp/types';
import { getApiUrl } from './server-env';

export type ApiHealthState = PublicHealth['status'] | 'unreachable';

/** Asks the API for its public health. Any network problem or odd answer counts as unreachable. */
export async function fetchApiHealth(): Promise<ApiHealthState> {
  try {
    const res = await fetch(`${getApiUrl()}/api/v1/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    const body = (await res.json()) as Partial<PublicHealth>;
    return body.status === 'ok' || body.status === 'error' ? body.status : 'unreachable';
  } catch {
    return 'unreachable';
  }
}
