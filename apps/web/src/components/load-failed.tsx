import { useTranslations } from 'next-intl';
import { FormMessage } from './form-message';

export function LoadFailed() {
  const t = useTranslations('status');
  return <FormMessage kind="error">{t('unreachable')}</FormMessage>;
}
