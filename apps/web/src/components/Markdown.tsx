import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';

/**
 * Author-written markdown (challenge descriptions). Raw HTML is never parsed (react-markdown
 * default) and the tree is sanitized as a second layer; links open in a new tab without referrer.
 */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown space-y-3 break-words text-sm leading-relaxed">
      <ReactMarkdown
        rehypePlugins={[rehypeSanitize]}
        components={{
          a: ({ node: _node, ...props }) => (
            <a {...props} target="_blank" rel="noopener noreferrer nofollow" />
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
