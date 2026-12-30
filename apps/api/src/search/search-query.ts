/**
 * Turns what a person typed into a PostgreSQL tsquery for the "simple" text-search
 * configuration. PostgreSQL has no Mongolian dictionary, so two things keep Mongolian words
 * findable:
 *   1. every word is matched as a prefix ("докер:*" finds "докерийг", "докерын"), and
 *   2. a word typed with a case, plural or verb ending is also tried without it
 *      ("докерийг" also looks for "докер:*").
 * The result contains only quoted letters, digits and . + # - , so nothing the user types can
 * change the query's structure.
 */

export const MAX_TOKENS = 8;
const MAX_TOKEN_LENGTH = 40;
const MIN_STEM_LENGTH = 3;
const MIN_STEMMED_WORD = 5;

/**
 * Common Mongolian endings, longest first. A word loses at most one of them, and only when at
 * least three letters stay.
 */
const SUFFIXES = [
  // plural + case
  'уудын',
  'үүдийн',
  'уудыг',
  'үүдийг',
  'уудаас',
  'үүдээс',
  'уудад',
  'үүдэд',
  // plural
  'нууд',
  'нүүд',
  'ууд',
  'үүд',
  // ablative, instrumental (after a long vowel with г)
  'гаас',
  'гээс',
  'гоос',
  'гөөс',
  'гаар',
  'гээр',
  'гоор',
  'гөөр',
  // genitive, accusative
  'ийн',
  'ийг',
  'ний',
  'ын',
  'ыг',
  'ны',
  // ablative
  'аас',
  'ээс',
  'оос',
  'өөс',
  // instrumental
  'аар',
  'ээр',
  'оор',
  'өөр',
  // comitative
  'тай',
  'тэй',
  'той',
  // directive
  'руу',
  'рүү',
  'луу',
  'лүү',
  // verbs: past, habitual, participle
  'жээ',
  'чээ',
  'лаа',
  'лээ',
  'лоо',
  'лөө',
  'даг',
  'дэг',
  'дог',
  'дөг',
  'сан',
  'сэн',
  'сон',
  'сөн',
  // verbs: infinitive, present-future
  'ах',
  'эх',
  'ох',
  'өх',
  'на',
  'нэ',
  'но',
  'нө',
  // dative-locative
  'д',
  'т',
];

const CYRILLIC_WORD = /^\p{Script=Cyrillic}+$/u;
/** Letters and digits, joined by single . + # - inside a word (node.js, c++, vue-router). */
const TOKEN = /[\p{L}\p{N}]+(?:[.\-+#][\p{L}\p{N}]+)*[+#]*/gu;

/** The word without its ending, or null when it has none that can safely go. */
export function stemMongolian(word: string): string | null {
  if (word.length < MIN_STEMMED_WORD || !CYRILLIC_WORD.test(word)) return null;
  for (const suffix of SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= MIN_STEM_LENGTH) {
      return word.slice(0, -suffix.length);
    }
  }
  return null;
}

/** Lower-case words of the query, without repeats, at most MAX_TOKENS. */
export function searchTokens(query: string): string[] {
  const words = query.toLocaleLowerCase('mn').normalize('NFC').match(TOKEN) ?? [];
  const unique: string[] = [];
  for (const word of words) {
    const token = word.slice(0, MAX_TOKEN_LENGTH);
    if (!unique.includes(token)) unique.push(token);
    if (unique.length === MAX_TOKENS) break;
  }
  return unique;
}

/** tsquery text for to_tsquery('simple', …), or null when the query has no words. */
export function buildPrefixQuery(query: string): string | null {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return null;
  return tokens
    .map((token) => {
      const stem = stemMongolian(token);
      return stem ? `('${token}':* | '${stem}':*)` : `'${token}':*`;
    })
    .join(' & ');
}

/** Escapes % _ and \ so text is matched literally by ILIKE. */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
