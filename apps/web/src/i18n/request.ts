import { DEFAULT_LOCALE, TIME_ZONE, messages } from '@itp/i18n';
import { getRequestConfig } from 'next-intl/server';

// Одоогоор зөвхөн монгол хэл. Бүх бичвэр packages/i18n/src/mn.json-д байна.
export default getRequestConfig(async () => ({
  locale: DEFAULT_LOCALE,
  messages,
  timeZone: TIME_ZONE,
}));
