import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { useEffect, useMemo, useRef, useState } from 'react';
import { vscodeApi } from './bridge.js';
import { collectMermaidReferences, dropForgedMermaidAttribute, injectMermaidSvg, renderMermaidCode, requestMermaid, subscribeMermaidUpdates } from './markdown-mermaid.js';
import { collectImageReferences, renderMarkdownImage, requestImages, retryImage, stripDisallowedImageSources, subscribeImageUpdates } from './markdown-images.js';
import { collectCandidates, linkifyPaths, requestPaths, subscribePathUpdates } from './markdown-paths.js';

marked.setOptions({ gfm: true, breaks: false });
marked.use({ renderer: {
  image: ({ href, title, text }) => renderMarkdownImage(href, text, title),
  code: ({ text, lang, raw }) => renderMermaidCode(lang, raw, text),
} });

const purifier = DOMPurify(window);
purifier.addHook('afterSanitizeAttributes', stripDisallowedImageSources);
purifier.addHook('uponSanitizeAttribute', dropForgedMermaidAttribute);

function retryTarget(target: EventTarget): string | null {
  const element = target instanceof Element ? target.closest('[data-retry-image]') : null;
  return element?.getAttribute('data-retry-image') ?? null;
}

export function Markdown({ text }: { text: string }): JSX.Element {
  const [imageVersion, setImageVersion] = useState(0);
  const referencedPaths = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => subscribeImageUpdates(() => referencedPaths.current, () => setImageVersion((version) => version + 1)), []);
  const [mermaidVersion, setMermaidVersion] = useState(0);
  const referencedDiagramKeys = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => subscribeMermaidUpdates(() => referencedDiagramKeys.current, () => setMermaidVersion((version) => version + 1)), []);
  const { html: renderedHtml, paths, diagrams } = useMemo(() => {
    const { result: parsed, references } = collectMermaidReferences(() => collectImageReferences(() => marked.parse(text, { async: false })));
    const { result, paths: found } = parsed;
    return { html: injectMermaidSvg(purifier.sanitize(typeof result === 'string' ? result : '')), paths: found, diagrams: references };
  }, [text, imageVersion, mermaidVersion]);
  const [pathVersion, setPathVersion] = useState(0);
  useEffect(() => {
    requestPaths(collectCandidates(renderedHtml));
    return subscribePathUpdates(() => setPathVersion((version) => version + 1));
  }, [renderedHtml]);
  // pathVersion invalidates the memo when the host answers a path request.
  const html = useMemo(() => linkifyPaths(renderedHtml), [renderedHtml, pathVersion]);
  useEffect(() => {
    referencedDiagramKeys.current = new Set(diagrams.keys());
    requestMermaid(diagrams);
  }, [html, diagrams]);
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
    const location = /^(.*?)(?::([1-9]\d*)(?::\d+)?|#L([1-9]\d*))$/.exec(href);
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
