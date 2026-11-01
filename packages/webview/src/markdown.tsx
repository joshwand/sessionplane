import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useEffect, useMemo, useRef, useState } from 'react';
import { vscodeApi } from './bridge.js';
import { collectImageReferences, renderMarkdownImage, requestImages, retryImage, stripDisallowedImageSources, subscribeImageUpdates } from './markdown-images.js';

marked.setOptions({ gfm: true, breaks: false });
marked.use({ renderer: { image: ({ href, title, text }) => renderMarkdownImage(href, text, title) } });

const purifier = DOMPurify(window);
purifier.addHook('afterSanitizeAttributes', stripDisallowedImageSources);

function retryTarget(target: EventTarget): string | null {
  const element = target instanceof Element ? target.closest('[data-retry-image]') : null;
  return element?.getAttribute('data-retry-image') ?? null;
}

export function Markdown({ text }: { text: string }): JSX.Element {
  const [imageVersion, setImageVersion] = useState(0);
  const referencedPaths = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => subscribeImageUpdates(() => referencedPaths.current, () => setImageVersion((version) => version + 1)), []);
  const { html, paths } = useMemo(() => {
    const { result, paths: found } = collectImageReferences(() => marked.parse(text, { async: false }));
    return { html: purifier.sanitize(typeof result === 'string' ? result : ''), paths: found };
  }, [text, imageVersion]);
  useEffect(() => {
    referencedPaths.current = paths;
    requestImages(paths);
  }, [html, paths]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} onKeyDown={(event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const path = retryTarget(event.target);
    if (path === null) return;
    event.preventDefault();
    retryImage(path);
  }} onClick={(event) => {
    const retryPath = retryTarget(event.target);
    if (retryPath !== null) {
      event.preventDefault();
      retryImage(retryPath);
      return;
    }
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
