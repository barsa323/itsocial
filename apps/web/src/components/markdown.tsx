import ReactMarkdown, { type Components, defaultUrlTransform } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';

/**
 * User Markdown → React elements. Three layers keep it safe (A8):
 *  1. raw HTML in the Markdown is dropped (skipHtml), never parsed or run;
 *  2. rehype-sanitize keeps only an allow-list of elements and attributes;
 *  3. links are passed through defaultUrlTransform, which removes javascript: and similar.
 * Images are shown as links, not loaded: an image from any server would tell that server who
 * is reading. Code blocks get colours from highlight.js classes (styled in globals.css).
 */
const components: Components = {
  a: ({ href, children }) => (
    <a href={href} rel="nofollow ugc noopener noreferrer" target="_blank">
      {children}
    </a>
  ),
  img: ({ src, alt }) =>
    typeof src === 'string' ? (
      <a href={src} rel="nofollow ugc noopener noreferrer" target="_blank">
        🖼 {alt || src}
      </a>
    ) : null,
};

export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={['markdown', className].filter(Boolean).join(' ')}>
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize, [rehypeHighlight, { detect: false }]]}
        urlTransform={defaultUrlTransform}
        components={components}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
