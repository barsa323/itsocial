import {
  ACCOUNT_ERROR_CODES,
  APP_CATEGORIES,
  APP_ERROR_CODES,
  FILE_PLATFORMS,
  FILE_SCAN_STATUSES,
  REJECT_CODES,
  VERSION_STATUSES,
  COMMON_ERROR_CODES,
  CONTENT_ERROR_CODES,
  EMAIL_TEMPLATES,
  MODERATION_ACTIONS,
  MODERATION_ERROR_CODES,
  NOTIFICATION_KINDS,
  POST_TYPES,
  REPORT_REASONS,
  REPORT_TARGET_TYPES,
  SEARCH_TYPES,
} from '@itp/types';
import { describe, expect, it } from 'vitest';
import { errorMessage, format, lookup, messages } from './index';

describe('i18n', () => {
  it('has a Mongolian message for every common error code', () => {
    for (const code of COMMON_ERROR_CODES) {
      expect(lookup(`errors.${code}`), code).toBeTruthy();
    }
  });

  it('has a Mongolian message for every account error code', () => {
    for (const code of ACCOUNT_ERROR_CODES) {
      expect(lookup(`errors.${code}`), code).toBeTruthy();
    }
  });

  it('has a Mongolian message for every content error code and a name for every post type', () => {
    for (const code of CONTENT_ERROR_CODES) {
      expect(lookup(`errors.${code}`), code).toBeTruthy();
    }
    for (const type of POST_TYPES) {
      expect(lookup(`postTypes.${type}`), type).toBeTruthy();
    }
  });

  it('has words for every app error, category, platform, status and reject code', () => {
    for (const code of APP_ERROR_CODES) expect(lookup(`errors.${code}`), code).toBeTruthy();
    for (const c of APP_CATEGORIES) expect(lookup(`appCategories.${c}`), c).toBeTruthy();
    for (const p of FILE_PLATFORMS) expect(lookup(`platforms.${p}`), p).toBeTruthy();
    for (const s of VERSION_STATUSES) expect(lookup(`versionStatus.${s}`), s).toBeTruthy();
    for (const s of FILE_SCAN_STATUSES) expect(lookup(`fileStatus.${s}`), s).toBeTruthy();
    for (const r of REJECT_CODES) expect(lookup(`apps.rejectCodes.${r}`), r).toBeTruthy();
  });

  it('has a subject and a body with the link for every email template', () => {
    for (const template of EMAIL_TEMPLATES) {
      expect(lookup(`emails.${template}.subject`), template).toBeTruthy();
      expect(lookup(`emails.${template}.body`), template).toContain('{link}');
    }
  });

  it('has words for every step 5 error, search type, notification, report reason and action', () => {
    for (const code of MODERATION_ERROR_CODES) expect(lookup(`errors.${code}`), code).toBeTruthy();
    for (const type of SEARCH_TYPES) expect(lookup(`search.types.${type}`), type).toBeTruthy();
    for (const kind of NOTIFICATION_KINDS) {
      expect(lookup(`notifications.kinds.${kind}`), kind).toBeTruthy();
    }
    for (const r of REPORT_REASONS) expect(lookup(`report.reasons.${r}`), r).toBeTruthy();
    for (const tt of REPORT_TARGET_TYPES)
      expect(lookup(`report.targetTypes.${tt}`), tt).toBeTruthy();
    for (const a of MODERATION_ACTIONS) expect(lookup(`admin.actions.${a}`), a).toBeTruthy();
  });

  it('falls back to the generic error message for unknown codes', () => {
    expect(errorMessage('SOMETHING_ELSE')).toBe(messages.errors.INTERNAL_ERROR);
  });

  it('keeps the two badge names distinct', () => {
    expect(messages.badges.verifiedDeveloper).toBe('Баталгаажсан хөгжүүлэгч');
    expect(messages.badges.virusScanned).toBe('Вирус шалгасан');
  });

  it('fills placeholders', () => {
    expect(format('{appName} платформ', { appName: 'X' })).toBe('X платформ');
    expect(format('{missing}', {})).toBe('{missing}');
  });
});
