import { HttpStatus } from '@nestjs/common';
import { TAG_PATTERN, TAGS_PER_POST_MAX } from '@itp/types';
import { AppException } from '../common/api-exception.filter';

/** Lower-cases, trims, drops a leading #, removes duplicates and checks the pattern. */
export function normalizeTags(input: readonly string[]): string[] {
  const names: string[] = [];
  for (const raw of input) {
    const name = raw.trim().replace(/^#/, '').toLowerCase();
    if (name === '') continue;
    if (!TAG_PATTERN.test(name)) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'TAG_INVALID', { tag: raw.slice(0, 40) });
    }
    if (!names.includes(name)) names.push(name);
  }
  if (names.length > TAGS_PER_POST_MAX) {
    throw new AppException(HttpStatus.BAD_REQUEST, 'TAG_INVALID', { max: TAGS_PER_POST_MAX });
  }
  return names;
}
