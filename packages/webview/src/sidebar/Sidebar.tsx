// Sidebar view: the session list the activity-bar view renders. Stage 1 is
// deliberately unstyled — a flat list of headings and session rows, where a
// row click asks the host to open that session's chat.

import { useEffect, useMemo, useReducer } from 'react';

import { onSidebarHostMessage, sidebarVscodeApi } from './bridge.js';
import { applySidebarMessage, initialSidebarState, sidebarRows } from './model.js';

export function Sidebar(): JSX.Element {
  const [state, dispatch] = useReducer(applySidebarMessage, initialSidebarState);

  useEffect(() => {
    const stop = onSidebarHostMessage(dispatch);
    // The host holds the session list before this view is resolved, and a view
    // can be re-resolved, so the handshake is what makes it push everything.
    sidebarVscodeApi().postMessage({ type: 'ready' });
    return stop;
  }, []);

  const rows = useMemo(() => sidebarRows(state), [state]);

  const open = (sessionId: string): void => {
    sidebarVscodeApi().postMessage({ type: 'openSession', sessionId });
  };

  return (
    <div className="sidebar">
      <ul className="sidebar-rows">
        {rows.map((row) => {
          if (row.kind === 'session') {
            return (
              <li key={row.id}>
                <button
                  type="button"
                  className="sidebar-session"
                  data-session-id={row.sessionId}
                  onClick={() => open(row.sessionId)}
                >
                  <span className="sidebar-session-title">{row.title}</span>
                  <span className="sidebar-session-meta">{row.description}</span>
                </button>
              </li>
            );
          }
          if (row.kind === 'heading') {
            return (
              <li key={row.id} className="sidebar-heading">
                <span className="sidebar-heading-label">{row.label}</span>
                <span className="sidebar-heading-count">{row.description}</span>
              </li>
            );
          }
          return (
            <li key={row.id} className="sidebar-message">
              {row.text}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
