import mn from './mn.json';

export { format } from './format';
export { TIME_ZONE, formatDate, formatDateTime, formatRelative } from './dates';

export type Messages = typeof mn;
export const messages: Messages = mn;
export const DEFAULT_LOCALE = 'mn';

/** Reads a dotted key such as "errors.NOT_FOUND". Returns undefined when the key is missing. */
export function lookup(key: string, source: unknown = messages): string | undefined {
  let node: unknown = source;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object' || !(part in node)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** Message for an API error code, falling back to the generic server error message. */
export function errorMessage(code: string): string {
  return lookup(`errors.${code}`) ?? mn.errors.INTERNAL_ERROR;
}
