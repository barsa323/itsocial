import { describe, expect, it } from 'vitest';
import {
  buildPrefixQuery,
  containsPattern,
  MAX_TOKENS,
  searchTokens,
  stemMongolian,
} from './search-query';

describe('stemMongolian', () => {
  it('drops a case ending when enough of the word stays', () => {
    expect(stemMongolian('докерийг')).toBe('докер');
    expect(stemMongolian('серверээс')).toBe('сервер');
    expect(stemMongolian('кодуудыг')).toBe('код');
    expect(stemMongolian('суулгах')).toBe('суулг');
    expect(stemMongolian('компьютерт')).toBe('компьютер');
  });

  it('leaves short words, latin words and words without a known ending alone', () => {
    expect(stemMongolian('код')).toBeNull();
    expect(stemMongolian('docker')).toBeNull();
    expect(stemMongolian('мэдээлэл')).toBeNull();
  });

  it('never leaves fewer than three letters', () => {
    expect(stemMongolian('гэрээс')).toBe('гэр');
    expect(stemMongolian('аваас')).toBeNull();
  });
});

describe('searchTokens', () => {
  it('lower-cases, splits and keeps technical names whole', () => {
    expect(searchTokens('Node.js ба C++ , vue-router!')).toEqual([
      'node.js',
      'ба',
      'c++',
      'vue-router',
    ]);
  });

  it('drops repeats and stops at the limit', () => {
    expect(searchTokens('a A a b')).toEqual(['a', 'b']);
    const many = Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ');
    expect(searchTokens(many)).toHaveLength(MAX_TOKENS);
  });

  it('removes every character that means something to tsquery', () => {
    expect(searchTokens(`'); DROP TABLE posts; -- | & ! : * ( ) <->`)).toEqual([
      'drop',
      'table',
      'posts',
    ]);
  });
});

describe('buildPrefixQuery', () => {
  it('matches each word as a prefix and also without its Mongolian ending', () => {
    expect(buildPrefixQuery('Докерийг суулгах')).toBe(
      "('докерийг':* | 'докер':*) & ('суулгах':* | 'суулг':*)",
    );
    expect(buildPrefixQuery('postgres')).toBe("'postgres':*");
  });

  it('returns null when nothing searchable is left', () => {
    expect(buildPrefixQuery('  !!! ')).toBeNull();
    expect(buildPrefixQuery('')).toBeNull();
  });
});

describe('containsPattern', () => {
  it('matches wildcards literally', () => {
    expect(containsPattern('a%b_c\\')).toBe('%a\\%b\\_c\\\\%');
  });
});
