import { describe, expect, it } from 'vitest';
import { makeExcerpt } from './excerpt';

describe('makeExcerpt', () => {
  it('keeps the words and drops Markdown marks', () => {
    expect(makeExcerpt('# Гарчиг\n\n**Тод** _налуу_ [холбоос](https://x.y) `код`')).toBe(
      'Гарчиг Тод налуу холбоос код',
    );
  });

  it('drops tags but keeps fenced code text', () => {
    expect(makeExcerpt('<script>alert(1)</script>\n```ts\nconst a = 1;\n```')).toBe(
      'alert(1) const a = 1;',
    );
  });

  it('cuts long text with an ellipsis', () => {
    const result = makeExcerpt('ү'.repeat(500), 10);
    expect(result).toHaveLength(10);
    expect(result.endsWith('…')).toBe(true);
  });
});
