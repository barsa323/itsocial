import { formatDateTime, formatRelative } from '@itp/i18n';

/**
 * "5 минутын өмнө", with the exact date and time on hover. The server and the browser read the
 * clock a moment apart, so the words can differ by a minute when the page hydrates; the warning
 * for that one text node is expected and suppressed.
 */
export function RelativeTime({ value, className }: { value: string; className?: string }) {
  return (
    <time
      dateTime={value}
      title={formatDateTime(value)}
      className={className}
      suppressHydrationWarning
    >
      {formatRelative(value)}
    </time>
  );
}
