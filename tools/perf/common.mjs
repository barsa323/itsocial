// Shared by the load-test scripts.

export const PERF_DATABASE = 'itp_perf';
/** Password of every made-up account in itp_perf. Not a secret: that database is local only. */
export const PERF_PASSWORD = 'perf-password-123';

export function perfDatabaseUrl(databaseUrl) {
  const url = new URL(databaseUrl);
  url.pathname = `/${PERF_DATABASE}`;
  return url.toString();
}

/** Exact percentile (nearest rank) of a list of numbers. */
export function percentile(values, p) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

export function median(values) {
  return percentile(values, 50);
}
