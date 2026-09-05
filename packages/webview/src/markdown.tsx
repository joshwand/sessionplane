import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useMemo } from 'react';
import { vscodeApi } from './bridge.js';

marked.setOptions({ gfm: true, breaks: false });

export function Markdown({ text }: { text: string }): JSX.Element {
  const html = useMemo(() => {
    const rendered = marked.parse(text, { async: false });
    return DOMPurify.sanitize(typeof rendered === 'string' ? rendered : '');
  }, [text]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} onClick={(event) => {
    const anchor = event.target instanceof Element ? event.target.closest('a') : null;
    // Read the original attribute: anchor.href resolves paths against the webview URL.
    const href = anchor?.getAttribute('href');
    if (!href?.startsWith('/') || href.startsWith('//')) return;
    event.preventDefault();
    const location = /^(.*?)(?::([1-9]\d*)|#L([1-9]\d*))$/.exec(href);
    let path = location?.[1] ?? href;
    try {
      path = decodeURIComponent(path);
    } catch {
      // A literal percent sign is valid in a filename.
    }
    const line = location === null ? undefined : Number(location[2] ?? location[3]);
    vscodeApi().postMessage({ type: 'openFile', path, ...(line !== undefined && Number.isSafeInteger(line) ? { line } : {}) });
  }} />;
}
