import 'server-only';
import { serverEnvSchema } from '@itp/config';

/** Platform name from configuration. The name is not decided yet, so it is never hard-coded. */
export function getAppName(): string {
  const name = process.env.APP_NAME;
  if (!name) throw new Error('APP_NAME is not set');
  return name;
}

export function getApiUrl(): string {
  const url = process.env.API_URL;
  if (!url) throw new Error('API_URL is not set');
  return url.replace(/\/$/, '');
}

/** Whether "Continue with Google" is set up. The API checks the same two values itself. */
export function isGoogleEnabled(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/** Upload limits from configuration, shown as hints. The API enforces them on its side. */
export function getUploadLimits(): { maxBytes: number; types: string[] } {
  const shape = serverEnvSchema.shape;
  return {
    maxBytes: shape.MAX_UPLOAD_BYTES.parse(process.env.MAX_UPLOAD_BYTES || undefined),
    types: shape.ALLOWED_FILE_TYPES.parse(process.env.ALLOWED_FILE_TYPES || undefined),
  };
}
