import type { FileScanStatus, VersionStatus } from '@itp/types';
import { Badge, cn } from '@itp/ui';
import { useTranslations } from 'next-intl';

const TONE: Record<VersionStatus | FileScanStatus, 'good' | 'bad' | 'wait'> = {
  draft: 'wait',
  scanning: 'wait',
  in_review: 'wait',
  awaiting_upload: 'wait',
  published: 'good',
  clean: 'good',
  scan_failed: 'bad',
  rejected: 'bad',
  taken_down: 'bad',
  infected: 'bad',
  invalid: 'bad',
  not_scanned: 'wait',
};

const toneClass = {
  good: 'border-accent/60 text-accent',
  bad: 'border-danger/60 text-danger',
  wait: '',
};

export function VersionStatusBadge({ status }: { status: VersionStatus }) {
  const t = useTranslations('versionStatus');
  return (
    <Badge className={toneClass[TONE[status]]} data-testid="version-status">
      {t(status)}
    </Badge>
  );
}

export function FileStatusBadge({ status }: { status: FileScanStatus }) {
  const t = useTranslations('fileStatus');
  return <Badge className={cn(toneClass[TONE[status]])}>{t(status)}</Badge>;
}

/** Words for a scan result code; an unknown code is a virus name. */
export function useScanResultText(): (code: string) => string {
  const t = useTranslations('apps.scanResults');
  return (code: string) =>
    t.has(code as 'timeout') ? t(code as 'timeout') : t('signature', { signature: code });
}
