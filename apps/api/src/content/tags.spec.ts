import { describe, expect, it } from 'vitest';
import { AppException } from '../common/api-exception.filter';
import { normalizeTags } from './tags';

describe('normalizeTags', () => {
  it('cleans and de-duplicates', () => {
    expect(normalizeTags([' TypeScript ', '#typescript', 'C++', 'node.js', ''])).toEqual([
      'typescript',
      'c++',
      'node.js',
    ]);
  });

  it('refuses odd characters and more than five tags', () => {
    expect(() => normalizeTags(['<script>'])).toThrow(AppException);
    expect(() => normalizeTags(['монгол'])).toThrow(AppException);
    expect(() => normalizeTags(['a', 'b', 'c', 'd', 'e', 'f'])).toThrow(AppException);
  });
});
