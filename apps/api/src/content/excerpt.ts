const EXCERPT_LENGTH = 280;

/**
 * Plain text for list cards, made from Markdown when the post is written. It keeps the words
 * and drops the markup; the card shows it as text, so nothing in it is ever interpreted.
 */
export function makeExcerpt(markdown: string, length = EXCERPT_LENGTH): string {
  const text = markdown
    .replace(/^\s*(```|~~~).*$/gm, ' ') // code fence lines (the code itself stays)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1') // images → alt text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // links → link text
    .replace(/<[^>]*>/g, ' ') // stray HTML tags
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '') // headings, quotes, list markers
    .replace(/(\*\*|__|\*|_|~~|`)/g, '') // emphasis and inline code marks
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= length) return text;
  return `${text.slice(0, length - 1).trimEnd()}…`;
}
