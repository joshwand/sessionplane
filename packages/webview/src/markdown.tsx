import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useMemo } from 'react';

marked.setOptions({ gfm: true, breaks: false });

export function Markdown({ text }: { text: string }): JSX.Element {
  const html = useMemo(() => {
    const rendered = marked.parse(text, { async: false });
    return DOMPurify.sanitize(typeof rendered === 'string' ? rendered : '');
  }, [text]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
