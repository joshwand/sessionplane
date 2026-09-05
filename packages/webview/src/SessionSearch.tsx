import { useEffect, useRef, useState } from 'react';
import type { RpcRequestMap } from '@vsagent/protocol';
import { onHostMessage, vscodeApi } from './bridge.js';

/** Full persisted transcript search, including messages outside the loaded page. */
export function SessionSearch({ onJump }: { onJump: (uuid: string) => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<RpcRequestMap['sessions.search']['result']>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);
  useEffect(() => onHostMessage(message => {
    if ((message.type !== 'sessionSearchResult' && message.type !== 'sessionSearchError') || message.requestId !== requestId.current) return;
    setLoading(false);
    if (message.type === 'sessionSearchResult') setResult(message.result);
    else setError(message.message);
  }), []);
  return <section className="session-search" aria-label="Session search">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Search this session</button>
    {open && <>
      <form onSubmit={event => {
        event.preventDefault();
        if (!query.trim()) return;
        setLoading(true); setError(undefined); setResult(undefined);
        vscodeApi().postMessage({ type: 'searchSession', query: query.trim(), requestId: ++requestId.current });
      }}>
        <input autoFocus aria-label="Search session messages" value={query} onChange={event => {
          setQuery(event.target.value); ++requestId.current;
          setLoading(false); setResult(undefined); setError(undefined);
        }} onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }} />
        <button type="submit" disabled={!query.trim() || loading}>Search</button>
      </form>
      {loading && <div role="status">Searching…</div>}
      {error && <div role="alert">{error}</div>}
      {result && <>
        <div role="status">{result.hits.length} results{result.stats.truncated ? ' (partial results)' : ''}</div>
        {result.warnings?.map((warning, index) => <div role="alert" key={index}>{warning}</div>)}
        <div className="session-search-results">{result.hits.map((hit, index) =>
          <button type="button" key={index} disabled={!hit.uuid} onClick={() => onJump(hit.uuid)}>
            <span>{hit.field}: </span>{hit.snippet}
          </button>)}</div>
      </>}
    </>}
  </section>;
}
